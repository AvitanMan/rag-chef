import { callKitchen } from "./kitchen-client";
import { loadPlanCatalog } from "./plan-chat-catalog";
import type { HouseholdContext } from "./household";
import { EMPTY_KITCHEN, type KitchenState } from "./kitchen-types";
import type { PlanChatAction } from "./plan-chat-actions";
import type { PlanChatContext, PlanChatContextResult, PlanChatReviewResult, PlanChatSnapshot, PlanChatTurnRequest, PlanChatTurnResponse } from "./plan-chat-contract";
import { interpretPlanChatTurn, parseDinnerTransfer } from "./plan-chat-turn";

type Plan = PlanChatSnapshot & Awaited<ReturnType<typeof loadPlanCatalog>> & { state: KitchenState };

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

  const sameDay = previous?.today === plan.today && previous.timezone === plan.timezone;
  const result = await callKitchen<PlanChatReviewResult>("/plan/review", {
    week: plan.week, timezone: plan.timezone, today: plan.today, expectedRevision: plan.current.revision, catalogRevision: plan.catalogRevision,
    actions, seed: previous?.seed ?? crypto.randomUUID(), occurredAt: sameDay && previous ? previous.occurredAt : new Date().toISOString(),
  }, household, signal);
  if ("problem" in result) {
    const choices = result.choices;
    // Reserve space for the other fields in the next bounded turn request.
    if (choices.length && new TextEncoder().encode(JSON.stringify(choices)).byteLength > 24_000) {
      return clarify("This request has too many possible matches. Make one change at a time or select the item in Pantry or Shopping.", context);
    }
    if (choices.length) { context.choices = choices; context.choiceRevision = plan.current.revision; }
    const keepReview = !!previous && !input.refresh;
    return { ...clarify(result.problem, context, !keepReview), awaitingCorrection: keepReview, choices: choices.map(item => item.label) };
  }
  if (!result.proposal.changes.length) return { kind: "answer", context, message: "Your kitchen already matches that request.", clearProposal: true };
  return { kind: "proposal", message, context, proposal: result.proposal };
}

export async function planChatTurn(input: PlanChatTurnRequest, household: HouseholdContext, signal?: AbortSignal) {
  const plan = await callKitchen<PlanChatContextResult>("/plan/context", input, household, signal);
  const response = "response" in plan ? plan.response :
    await respond(input, { ...plan, state: plan.current.state ?? EMPTY_KITCHEN, ...await loadPlanCatalog() }, household, signal);
  // Household access, state and (for recipe-dependent turns) catalog policy may change while interpreting a turn.
  await callKitchen("/plan/confirm", { expectedRevision: input.expectedRevision, catalogRevision: plan.catalogRevision }, household, signal);
  return response;
}
