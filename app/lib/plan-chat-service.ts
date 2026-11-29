import { catalogReadService } from "./catalog-read-service";
import { validateHouseholdContext, type HouseholdContext } from "./household";
import { commitKitchenCommand, findKitchenCommand, getPlanningCatalogRevision, KitchenReviewStaleError } from "./kitchen-command-store";
import { kitchenCommandHash } from "./kitchen-command-validation";
import { KitchenConflictError, kitchenService } from "./kitchen-service";
import { EMPTY_KITCHEN } from "./kitchen-types";
import { validateKitchenWrite } from "./kitchen-validation";
import { buildPlanChatPreview, parsePlanChatActions, PlanChatActionError, type PlanChatAction } from "./plan-chat-actions";
import type { PlanChatApplyRequest, PlanChatContext, PlanChatReview, PlanChatTurnRequest, PlanChatTurnResponse } from "./plan-chat-contract";
import { interpretPlanChatTurn, parseDinnerTransfer } from "./plan-chat-turn";
import { dayExpiresAt, planningTimezone } from "./planning-day";
import { householdDate } from "./private-storage";
import { canonicalIngredient, parseMeasure } from "./quantities";
import { shoppingForWeek } from "./shopping-purchases";

async function loadPlan(input: Pick<PlanChatTurnRequest, "week" | "timezone" | "expectedRevision">, context: HouseholdContext) {
  const current = await kitchenService.read(context);
  if (current.revision !== input.expectedRevision) throw new KitchenConflictError(current);
  const timezone = planningTimezone(input, context);
  const catalogRevision = await getPlanningCatalogRevision();
  const catalog = await catalogReadService.list(1000, { forKitchen: true });
  return {
    current, state: current.state ?? EMPTY_KITCHEN, timezone, week: input.week, today: householdDate(timezone), catalogRevision,
    recipes: catalog.map(row => row.recipe),
    metadataByRecipeId: Object.fromEntries(catalog.flatMap(row => row.metadata ? [[row.recipe.id, row.metadata]] : [])),
    contentHashesByRecipeId: Object.fromEntries(catalog.map(row => [row.recipe.id, row.contentHash])),
  };
}

type Plan = Awaited<ReturnType<typeof loadPlan>>;

/** A refreshed proposal may change amounts, but it must still address the same dinner or pantry batch. */
async function targetIdentity(actions: PlanChatAction[], plan: Plan, context: HouseholdContext) {
  const { state } = plan;
  const dinner = (date: string) => {
    const meal = state.meals[date];
    return meal ? { id: meal.id, recipeId: meal.recipeId } : null;
  };
  const targets = actions.map(action => {
    if (action.kind === "move" || action.kind === "swap") return [dinner(action.from), dinner(action.to)];
    if (action.kind === "undo_cooked") return [dinner(action.date), state.meals[action.date]?.completion?.id ?? null];
    if ("date" in action) return dinner(action.date);
    if (action.kind === "check" || action.kind === "purchase") {
      const ingredient = canonicalIngredient(action.name);
      const matches = (key: string, name: string) => action.itemKey ? key === action.itemKey : canonicalIngredient(name) === ingredient;
      const rows = shoppingForWeek(state, plan.week, plan.today)
        .filter(row => matches(row.key, row.name))
        .map(row => ({ dinners: row.mealDates.map(dinner), dimension: parseMeasure(row.measure)?.dimension ?? row.measure,
          cycle: state.shoppingCycles?.[row.key] ?? null }));
      if (action.kind === "check") return rows;
      // The row key includes the remaining shortage, so a purchase can create a
      // fresh key while still recording exactly what another cook is reviewing.
      const purchases = (state.shoppingPurchases ?? []).filter(receipt => receipt.week === plan.week)
        .flatMap(receipt => receipt.items.filter(item => matches(item.key, item.pantry.name))
          .map(item => [receipt.id, item.key, item.cycleId ?? null, item.pantry.id]));
      return purchases.length ? { rows, purchases } : rows;
    }
    if (action.kind === "pantry_set") {
      return state.pantry.filter(item => action.batchId ? item.id === action.batchId :
        canonicalIngredient(item.name) === canonicalIngredient(action.name)).map(item => item.id).sort();
    }
    return null;
  });
  return kitchenCommandHash({ actions, targets, household: context.householdId, actor: context.userId });
}

async function prepare(actions: PlanChatAction[], plan: Plan, context: HouseholdContext, seed: string, occurredAt: string) {
  const result = buildPlanChatPreview({ ...plan, actions, seed, occurredAt });
  validateKitchenWrite({ revision: plan.current.revision, state: result.next });
  const { week, timezone, today, catalogRevision } = plan;
  const fields = { week, timezone, today, catalogRevision, expectedRevision: plan.current.revision, actions, seed, occurredAt,
    targets: await targetIdentity(actions, plan, context) };
  const digest = await kitchenCommandHash({ ...fields, changes: result.changes, shopping: result.shoppingDelta, next: result.next });
  const review: PlanChatReview = { ...fields, digest };
  return { result, review };
}

function clarify(message: string, context: PlanChatContext, clearProposal = true): PlanChatTurnResponse {
  return { kind: "clarification", message, context, clearProposal };
}

function offeredChoice(input: PlanChatTurnRequest, plan: Plan) {
  const choices = input.context?.choices ?? [];
  const exact = choices.find(choice => choice.label === input.message);
  if (exact) return exact;
  if (choices.length !== 1 || !choices[0].label.startsWith("Swap ")) return;
  const choice = choices[0];
  const reply = input.message.trim().replace(/[.!]+$/, "").trim();
  if (/^(?:(?:yes|yeah|yep|sure|ok(?:ay)?)(?:,? (?:please|swap (?:them|the dinners)))?|swap them)(?: please)?$/i.test(reply)) return choice;
  const transfer = parseDinnerTransfer(reply, plan);
  if (transfer?.kind !== "swap") return;
  const [swap, anotherSwap] = choice.actions.filter(action => action.kind === "swap");
  if (swap?.kind === "swap" && !anotherSwap) {
    if (transfer.from === swap.from && transfer.to === swap.to || transfer.from === swap.to && transfer.to === swap.from) return choice;
  }
}

async function respond(input: PlanChatTurnRequest, plan: Plan, household: HouseholdContext, signal?: AbortSignal): Promise<PlanChatTurnResponse> {
  const previous = input.proposal;
  const context: PlanChatContext = { recipeIds: input.context?.recipeIds ?? [], focusedRecipeId: input.context?.focusedRecipeId,
    focusedMealId: input.context?.focusedMealId, suggestionDate: input.context?.suggestionDate };
  if (previous && previous.targets !== await targetIdentity(previous.actions, plan, household)) {
    if (previous.actions.some(action => action.kind === "purchase")) {
      return clarify("Your kitchen changed since this purchase was reviewed. Check Shopping for the recorded purchase before asking to record it again.", context);
    }
    return clarify("A dinner or pantry batch in this proposal changed. Tell me which change you want to make now.", context);
  }

  let actions: PlanChatAction[];
  let message = "Review these changes to your kitchen.";
  const choice = offeredChoice(input, plan);
  if (input.refresh && previous) {
    actions = previous.actions;
    context.clarification = input.context?.clarification;
    if (input.context?.choiceRevision === plan.current.revision) {
      context.choiceRevision = input.context.choiceRevision;
      context.choices = input.context.choices;
    }
    message = "Review this proposal for your current kitchen.";
  } else if (choice) {
    if (input.context?.choiceRevision !== plan.current.revision)
      return { ...clarify("Your kitchen changed. Ask again to see the current choices.", context, !previous), awaitingCorrection: !!previous };
    actions = choice.actions;
  } else {
    const turn = await interpretPlanChatTurn({ ...plan, query: input.message, revision: plan.current.revision,
      history: input.history, pendingActions: previous?.actions, pendingSeed: previous?.seed, pendingOccurredAt: previous?.occurredAt,
      recipeIds: context.recipeIds, focusedRecipeId: context.focusedRecipeId, focusedMealId: context.focusedMealId, suggestionDate: context.suggestionDate,
      clarification: input.context?.clarification, provider: input.provider, model: input.model }, household, signal);
    if (turn.recipeIds) context.recipeIds = turn.recipeIds;
    if (turn.focusedRecipeId !== undefined) {
      if (turn.focusedRecipeId !== context.focusedRecipeId) context.focusedMealId = turn.focusedRecipeId === null ? undefined : null;
      context.focusedRecipeId = turn.focusedRecipeId ?? undefined;
    }
    if (turn.focusedMealId !== undefined) context.focusedMealId = turn.focusedMealId;
    if (turn.suggestionDate !== undefined) context.suggestionDate = turn.suggestionDate;
    if (turn.kind !== "proposal") {
      const previousClarification = input.context?.clarification;
      context.clarification = turn.clarification === undefined && previousClarification?.kind !== "saved_dinner_day"
        ? previousClarification : turn.clarification ?? undefined;
      if (turn.kind === "answer" && input.context?.choices) {
        context.choices = input.context.choices;
        context.choiceRevision = input.context.choiceRevision;
      }
      const unresolved = context.clarification || context.choices?.length || turn.awaitingCorrection ||
        (turn.kind === "clarification" && turn.clearProposal !== false);
      return { kind: turn.kind, message: turn.message, context, manualViews: turn.manualViews,
        ...(turn.kind === "clarification" && previous ? { clearProposal: false } : {}),
        choices: context.choices?.map(item => item.label), ...(unresolved && previous ? { awaitingCorrection: true } : {}) };
    }
    actions = turn.actions;
    message = turn.message;
  }

  try {
    const sameDay = previous?.today === plan.today && previous?.timezone === plan.timezone;
    const { result, review } = await prepare(parsePlanChatActions(actions), plan, household,
      previous?.seed ?? crypto.randomUUID(), sameDay && previous ? previous.occurredAt : new Date().toISOString());
    if (!result.changes.length) return { kind: "answer", context, message: "Your kitchen already matches that request.", clearProposal: true };
    const shopping = result.shoppingDelta.map(item =>
      `${item.name}: ${item.before ?? "none"} → ${item.after ?? "none"}${item.needsReview ? " · Check amount" : ""}`);
    return { kind: "proposal", message, context, proposal: { review, changes: result.changes, shopping } };
  } catch (error) {
    if (!(error instanceof PlanChatActionError)) throw error;
    const choices = error.choices ?? [];
    // Reserve space for the other fields in the next bounded turn request.
    if (choices.length && new TextEncoder().encode(JSON.stringify(choices)).byteLength > 24_000) {
      return clarify("This request has too many possible matches. Make one change at a time or select the item in Pantry or Shopping.", context);
    }
    if (choices.length) { context.choices = choices; context.choiceRevision = plan.current.revision; }
    const keepReview = !!previous && !input.refresh;
    return { ...clarify(error.message, context, !keepReview), awaitingCorrection: keepReview, choices: choices.map(item => item.label) };
  }
}

export async function planChatTurn(input: PlanChatTurnRequest, household: HouseholdContext, signal?: AbortSignal) {
  const plan = await loadPlan(input, household);
  const response = await respond(input, plan, household, signal);
  // Interpretation may wait for a provider; a later edit, revocation or source change invalidates the result.
  const latest = await kitchenService.read(household);
  if (latest.revision !== plan.current.revision) throw new KitchenConflictError(latest);
  if (await getPlanningCatalogRevision() !== plan.catalogRevision) throw new KitchenReviewStaleError();
  await validateHouseholdContext(household);
  return response;
}

export async function applyPlanChat({ commandId, review }: PlanChatApplyRequest, household: HouseholdContext) {
  const requestHash = await kitchenCommandHash({ type: "ApplyPlanChat", commandId, review });
  const existing = await findKitchenCommand(commandId, requestHash, household);
  if (existing) return existing;
  try {
    const plan = await loadPlan(review, household);
    if (plan.catalogRevision !== review.catalogRevision || plan.today !== review.today || plan.timezone !== review.timezone) throw new KitchenReviewStaleError();
    const prepared = await prepare(review.actions, plan, household, review.seed, review.occurredAt);
    if (prepared.review.digest !== review.digest || prepared.review.targets !== review.targets || !prepared.result.changes.length) throw new KitchenReviewStaleError();
    return await commitKitchenCommand({ current: plan.current, commandId, requestHash, applied: true, state: prepared.result.next,
      reviewedPlan: { catalogRevision: plan.catalogRevision, expiresAt: dayExpiresAt(plan.today, plan.timezone) } }, household);
  } catch (error) {
    if (error instanceof KitchenConflictError || error instanceof KitchenReviewStaleError || error instanceof PlanChatActionError) {
      const concurrent = await findKitchenCommand(commandId, requestHash, household);
      if (concurrent) return concurrent;
      if (error instanceof PlanChatActionError) throw new KitchenReviewStaleError();
    }
    throw error;
  }
}
