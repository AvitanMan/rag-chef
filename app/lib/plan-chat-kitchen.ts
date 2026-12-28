import { loadPlanCatalog } from "./plan-chat-catalog";
import { validateHouseholdContext, type HouseholdContext } from "./household";
import { commitKitchenCommand, findKitchenCommand, getPlanningCatalogRevision, KitchenReviewStaleError } from "./kitchen-command-store";
import { kitchenCommandHash } from "./kitchen-command-validation";
import { KitchenConflictError, kitchenService } from "./kitchen-service";
import { EMPTY_KITCHEN } from "./kitchen-types";
import { validateKitchenWrite } from "./kitchen-validation";
import { buildPlanChatPreview, PlanChatActionError, type PlanChatAction } from "./plan-chat-actions";
import type { PlanChatApplyRequest, PlanChatContextResult, PlanChatReview, PlanChatReviewResult, PlanChatTurnRequest } from "./plan-chat-contract";
import { directShortageQuestion, savedShoppingAnswer } from "./plan-chat-shopping";
import { parsePlanChatApply, parsePlanChatTurn, parsePlanReviewPreparation, parsePlanConfirmation } from "./plan-chat-validation";
import { dayExpiresAt, planningTimezone } from "./planning-day";
import { householdDate } from "./private-storage";
import { canonicalIngredient, parseMeasure } from "./quantities";
import { shoppingForWeek } from "./shopping-purchases";

async function readWeek(input: Pick<PlanChatTurnRequest, "week" | "timezone" | "expectedRevision">, context: HouseholdContext) {
  const current = await kitchenService.read(context);
  if (current.revision !== input.expectedRevision) throw new KitchenConflictError(current);
  const timezone = planningTimezone(input, context);
  return { current, timezone, week: input.week, today: householdDate(timezone) };
}

type KitchenWeek = Awaited<ReturnType<typeof readWeek>>;

async function loadPlan(input: Pick<PlanChatTurnRequest, "week" | "timezone" | "expectedRevision">, household: HouseholdContext, withRecipes = true) {
  const week = await readWeek(input, household);
  const catalogRevision = await getPlanningCatalogRevision();
  const catalog = withRecipes ? await loadPlanCatalog() : { recipes: [], metadataByRecipeId: {}, contentHashesByRecipeId: {} };
  return { ...week, state: week.current.state ?? EMPTY_KITCHEN, catalogRevision, ...catalog };
}

type Plan = Awaited<ReturnType<typeof loadPlan>>;

/** A refreshed proposal may change amounts, but it must still address the same dinner or pantry batch. */
async function targetIdentity(actions: PlanChatAction[], plan: KitchenWeek, context: HouseholdContext) {
  const state = plan.current.state ?? EMPTY_KITCHEN;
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

async function applyPlanChat({ commandId, review }: PlanChatApplyRequest, household: HouseholdContext) {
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

async function turnContext(input: PlanChatTurnRequest, household: HouseholdContext): Promise<PlanChatContextResult> {
  const plan = await readWeek(input, household);
  const previous = input.proposal;
  const shortage = !input.refresh && !input.context?.choices?.some(choice => choice.label === input.message)
    && directShortageQuestion(input.message);
  if (previous && previous.targets !== await targetIdentity(previous.actions, plan, household)) {
    const message = previous.actions.some(action => action.kind === "purchase")
      ? "Your kitchen changed since this purchase was reviewed. Check Shopping for the recorded purchase before asking to record it again."
      : "A dinner or pantry batch in this proposal changed. Tell me which change you want to make now.";
    const { recipeIds = [], focusedRecipeId, focusedMealId, suggestionDate } = input.context ?? {};
    return { response: { kind: "clarification", message, context: { recipeIds, focusedRecipeId, focusedMealId, suggestionDate }, clearProposal: true },
      catalogRevision: shortage ? null : await getPlanningCatalogRevision() };
  }
  if (shortage) {
    const context = input.context ?? { recipeIds: [] };
    const message = savedShoppingAnswer({ ...plan, state: plan.current.state ?? EMPTY_KITCHEN }, shortage);
    return { response: { kind: "answer", message, context, choices: context.choices?.map(choice => choice.label),
      ...(previous && (context.clarification || context.choices?.length) ? { awaitingCorrection: true } : {}) }, catalogRevision: null };
  }
  return { ...plan, catalogRevision: await getPlanningCatalogRevision() };
}

async function reviewTurn(input: ReturnType<typeof parsePlanReviewPreparation>, household: HouseholdContext): Promise<PlanChatReviewResult> {
  // The gateway already loaded the Catalog for interpretation. Only these previews use recipe content again.
  const withRecipes = input.actions.some(action => action.kind === "place" || action.kind === "fill");
  const plan = await loadPlan(input, household, withRecipes);
  if (plan.catalogRevision !== input.catalogRevision || plan.today !== input.today) throw new KitchenReviewStaleError();
  try {
    const { result, review } = await prepare(input.actions, plan, household, input.seed, input.occurredAt);
    const shopping = result.shoppingDelta.map(item =>
      `${item.name}: ${item.before ?? "none"} → ${item.after ?? "none"}${item.needsReview ? " · Check amount" : ""}`);
    return { proposal: { review, changes: result.changes, shopping } };
  } catch (error) {
    if (!(error instanceof PlanChatActionError)) throw error;
    return { problem: error.message, choices: error.choices ?? [] };
  }
}

export async function handleKitchenPlanRequest(path: string, input: unknown, household: HouseholdContext) {
  if (path === "/plan/context") return turnContext(parsePlanChatTurn(input), household);
  if (path === "/plan/review") return reviewTurn(parsePlanReviewPreparation(input), household);
  if (path === "/plan/apply") return applyPlanChat(parsePlanChatApply(input), household);
  if (path === "/plan/confirm") {
    const check = parsePlanConfirmation(input);
    const latest = await kitchenService.read(household);
    if (latest.revision !== check.expectedRevision) throw new KitchenConflictError(latest);
    if (check.catalogRevision !== null && await getPlanningCatalogRevision() !== check.catalogRevision) throw new KitchenReviewStaleError();
    await validateHouseholdContext(household);
    return true;
  }
  throw new Error("Unknown Kitchen planning operation.");
}
