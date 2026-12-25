import type { KitchenDocument } from "./kitchen-types";
import type { ChefProvider } from "./chef-schema";
import type { PlanChatAction } from "./plan-chat-actions";

export function planChatActionId(seed: string, index: number) {
  return `plan-chat-${seed}-${index}`;
}

export type PlanChatClarification =
  | { kind: "placement_recipe"; date?: string; append?: boolean }
  | { kind: "purchase_amount"; name: string; append: boolean }
  | { kind: "saved_dinner_day"; recipeId: string; request: string };

export interface PlanChatContext {
  recipeIds?: string[];
  focusedRecipeId?: string;
  /** A dinner ID refers to a saved meal. Null refers to the recipe. Older threads can omit this field. */
  focusedMealId?: string | null;
  suggestionDate?: string;
  clarification?: PlanChatClarification;
  choices?: Array<{ label: string; actions: PlanChatAction[] }>;
  /** A clarification choice refers to items in one saved kitchen revision. */
  choiceRevision?: number;
}

export interface PlanChatReview {
  week: string;
  expectedRevision: number;
  timezone: string;
  today: string;
  catalogRevision: number;
  actions: PlanChatAction[];
  seed: string;
  occurredAt: string;
  /** Identity of the slots and batches targeted by a saved proposal. */
  targets: string;
  digest: string;
}

export interface PlanChatProposal {
  review: PlanChatReview;
  changes: string[];
  shopping: string[];
}

export interface PlanChatTurnRequest {
  week: string;
  timezone?: string;
  expectedRevision: number;
  message: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  context?: PlanChatContext;
  proposal?: PlanChatReview;
  refresh?: boolean;
  provider?: ChefProvider;
  model?: string;
}

export interface PlanChatTurnResponse {
  kind: "answer" | "clarification" | "proposal";
  message: string;
  context: PlanChatContext;
  proposal?: PlanChatProposal;
  choices?: string[];
  clearProposal?: boolean;
  awaitingCorrection?: boolean;
  manualViews?: Array<"plan" | "pantry" | "shopping" | "recipes">;
}

export interface PlanChatApplyRequest {
  commandId: string;
  review: PlanChatReview;
}

/** Private Kitchen binding responses. Browser turn and review shapes stay version-compatible. */
export interface PlanChatSnapshot {
  current: KitchenDocument;
  week: string;
  timezone: string;
  today: string;
  catalogRevision: number;
}

export type PlanChatContextResult = PlanChatSnapshot | { response: PlanChatTurnResponse; catalogRevision: number | null };

export type PlanChatReviewResult =
  | { proposal: PlanChatProposal }
  | { problem: string; choices: NonNullable<PlanChatContext["choices"]> };
