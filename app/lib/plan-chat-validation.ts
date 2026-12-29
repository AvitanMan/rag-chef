import { checkPlanningScope, KitchenCommandValidationError } from "./kitchen-command-validation";
import { calendarDate, parsePlanChatActions } from "./plan-chat-actions";
import type { PlanChatApplyRequest, PlanChatClarification, PlanChatContext, PlanChatReview, PlanChatTurnRequest } from "./plan-chat-contract";

function invalid(): never { throw new KitchenCommandValidationError("Invalid Plan chat request. Refresh Plan and try again."); }

function fields(value: unknown, allowed: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid();
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) invalid();
  return value;
}

function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value;
}

function actions(value: unknown) {
  try { return parsePlanChatActions(value); }
  catch { return invalid(); }
}

function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) invalid();
  return value;
}

function readClarification(input: unknown): PlanChatClarification {
  if (!input || typeof input !== "object" || !("kind" in input)) return invalid();
  if (input.kind === "placement_recipe") {
    const value = fields(input, ["kind", "date", "append"]);
    if (value.date !== undefined && !calendarDate(value.date)) return invalid();
    if (value.append !== undefined && typeof value.append !== "boolean") return invalid();
    return { kind: "placement_recipe", date: value.date, append: value.append };
  }
  if (input.kind === "purchase_amount") {
    const value = fields(input, ["kind", "name", "append"]);
    if (typeof value.append !== "boolean") return invalid();
    return { kind: "purchase_amount", name: text(value.name, 200), append: value.append };
  }
  if (input.kind === "saved_dinner_day") {
    const value = fields(input, ["kind", "recipeId", "request"]);
    return { kind: "saved_dinner_day", recipeId: text(value.recipeId, 200), request: text(value.request, 1000) };
  }
  return invalid();
}

function readContext(input: unknown): PlanChatContext {
  const value = fields(input, ["recipeIds", "focusedRecipeId", "focusedMealId", "suggestionDate", "clarification", "choices", "choiceRevision"]);
  const context: PlanChatContext = {};
  if (value.recipeIds !== undefined) context.recipeIds = list(value.recipeIds, 3).map(id => text(id, 200));
  if (value.focusedRecipeId !== undefined) context.focusedRecipeId = text(value.focusedRecipeId, 200);
  if (value.focusedMealId !== undefined) context.focusedMealId = value.focusedMealId === null ? null : text(value.focusedMealId, 200);
  if (value.suggestionDate !== undefined) {
    if (!calendarDate(value.suggestionDate)) return invalid();
    context.suggestionDate = value.suggestionDate;
  }
  if (value.clarification !== undefined) context.clarification = readClarification(value.clarification);
  if (value.choices !== undefined) {
    context.choices = list(value.choices, 50).map(item => {
      const choice = fields(item, ["label", "actions"]);
      return { label: text(choice.label, 500), actions: actions(choice.actions) };
    });
    context.choiceRevision = revision(value.choiceRevision);
  }
  return context;
}

function readReview(input: unknown): PlanChatReview {
  const value = fields(input, ["week", "timezone", "expectedRevision", "today", "catalogRevision", "actions", "seed", "occurredAt", "targets", "digest"]);
  checkPlanningScope(value);
  const day = text(value.today, 10), occurredAt = text(value.occurredAt, 24);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(occurredAt)) || new Date(occurredAt).toISOString() !== occurredAt) invalid();
  const targets = text(value.targets, 64), digest = text(value.digest, 64);
  if (![targets, digest].every(hash => /^[a-f0-9]{64}$/.test(hash))) invalid();
  return { week: value.week as string, timezone: text(value.timezone, 100), expectedRevision: revision(value.expectedRevision), today: day,
    catalogRevision: revision(value.catalogRevision), actions: actions(value.actions), seed: text(value.seed, 80), occurredAt, targets, digest };
}

export function parsePlanChatTurn(input: unknown): PlanChatTurnRequest {
  const value = fields(input, ["week", "timezone", "expectedRevision", "message", "history", "context", "proposal", "refresh", "provider", "model"]);
  checkPlanningScope(value);
  if (value.refresh !== undefined && typeof value.refresh !== "boolean") invalid();
  const proposal = value.proposal === undefined ? undefined : readReview(value.proposal);
  if (proposal && proposal.week !== value.week || value.refresh && !proposal) invalid();
  const message = value.refresh && value.message === "" ? "" : text(value.message, 1000).trim();
  const history = value.history === undefined ? undefined : list(value.history, 6).map(item => {
    const turn = fields(item, ["role", "content"]);
    if (turn.role !== "user" && turn.role !== "assistant") invalid();
    return { role: turn.role as "user" | "assistant", content: text(turn.content, 1000) };
  });
  if (value.provider !== undefined && value.provider !== "ollama" && value.provider !== "openai") invalid();
  return { week: value.week as string, expectedRevision: revision(value.expectedRevision), timezone: value.timezone as string | undefined, message,
    history, context: value.context === undefined ? undefined : readContext(value.context), proposal, refresh: value.refresh as boolean | undefined,
    provider: value.provider, model: value.model === undefined ? undefined : text(value.model, 120) };
}

export function parsePlanChatApply(input: unknown): PlanChatApplyRequest {
  const value = fields(input, ["commandId", "review"]);
  return { commandId: text(value.commandId, 200), review: readReview(value.review) };
}

export function parsePlanReviewPreparation(input: unknown) {
  const value = fields(input, ["week", "timezone", "expectedRevision", "today", "catalogRevision", "actions", "seed", "occurredAt"]);
  checkPlanningScope(value);
  const occurredAt = text(value.occurredAt, 24);
  if (!calendarDate(value.today) || !Number.isFinite(Date.parse(occurredAt)) || new Date(occurredAt).toISOString() !== occurredAt) invalid();
  return { week: value.week as string, timezone: text(value.timezone, 100), expectedRevision: revision(value.expectedRevision),
    today: value.today, catalogRevision: revision(value.catalogRevision), actions: actions(value.actions), seed: text(value.seed, 80), occurredAt };
}

export function parsePlanConfirmation(input: unknown) {
  const value = fields(input, ["expectedRevision", "catalogRevision"]);
  return { expectedRevision: revision(value.expectedRevision), catalogRevision: value.catalogRevision === null ? null : revision(value.catalogRevision) };
}
