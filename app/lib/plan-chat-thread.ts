import type { KitchenDocument } from "./kitchen-types";
import { planChatActionId, type PlanChatTurnResponse } from "./plan-chat-contract";

type Message = { role: "user" | "assistant"; content: string };
type Proposal = NonNullable<PlanChatTurnResponse["proposal"]> & { commandId: string };
type ReviewActions = Proposal["review"]["actions"];
type UnansweredTurn = { id: string; text: string };
export type Thread = {
  messages: Message[];
  context?: PlanChatTurnResponse["context"];
  choices?: string[];
  manualViews?: PlanChatTurnResponse["manualViews"];
  proposal?: Proposal;
  pending?: boolean;
  unanswered?: UnansweredTurn;
  interruptedCorrection?: UnansweredTurn;
  awaitingCorrection?: boolean;
};

function appliedContext(context: Thread["context"], review: Proposal["review"], document: KitchenDocument) {
  if (!context?.focusedRecipeId) return context;
  const index = review.actions.findLastIndex(action => action.kind === "place" && action.recipeId === context.focusedRecipeId);
  if (index < 0) return context;
  const id = planChatActionId(review.seed, index);
  const dinner = Object.values(document.state?.meals ?? {}).find(meal => meal.id === id && meal.recipeId === context.focusedRecipeId);
  return { ...context, focusedRecipeId: dinner?.recipeId, focusedMealId: dinner?.id };
}

function onlyAddsActions(previous: ReviewActions, next: ReviewActions) {
  return next.length > previous.length && previous.every((action, index) => {
    const candidate: Record<string, unknown> = next[index];
    const fields = Object.entries(action);
    return fields.length === Object.keys(candidate).length && fields.every(([key, value]) => candidate[key] === value);
  });
}

export function parseThread(raw: string | null, week: string): Thread {
  try {
    const data = JSON.parse(raw || "null") as Thread | null;
    if (!data || !Array.isArray(data.messages) || !data.messages.every(turn =>
      turn && (turn.role === "assistant" || turn.role === "user") && typeof turn.content === "string")) return { messages: [] };
    if (data.choices && (!Array.isArray(data.choices) || !data.choices.every(choice => typeof choice === "string"))) return { messages: data.messages };
    if (data.manualViews && (!Array.isArray(data.manualViews) || !data.manualViews.every(view => ["plan", "pantry", "shopping", "recipes"].includes(view)))) return { messages: data.messages };
    const draft = data.proposal;
    if (draft && (draft.review?.week !== week || typeof draft.review.digest !== "string" || typeof draft.commandId !== "string"
      || !Array.isArray(draft.review.actions) || !Array.isArray(draft.changes) || !Array.isArray(draft.shopping)
      || ![...draft.changes, ...draft.shopping].every(line => typeof line === "string"))) return { messages: data.messages };
    for (const field of ["unanswered", "interruptedCorrection"] as const) {
      const turn = data[field];
      if (turn && (typeof turn.id !== "string" || typeof turn.text !== "string")) delete data[field];
    }
    return data;
  } catch { return { messages: [] }; }
}

function earlierCorrection(thread: Thread, text: string) {
  return thread.interruptedCorrection
    ?? (thread.proposal && thread.unanswered?.text !== text ? thread.unanswered : undefined);
}

export function awaitingReply(thread: Thread, text: string, id: string): Thread {
  return { ...thread, interruptedCorrection: earlierCorrection(thread, text), unanswered: { id, text } };
}

export function answeredTurn(thread: Thread, text: string, refresh: boolean, result: PlanChatTurnResponse,
  createCommandId: () => string): { thread: Thread; approvedDigest?: string } {
  const proposal = thread.proposal;
  const interruptedCorrection = earlierCorrection(thread, text);
  let answer: PlanChatTurnResponse = result;
  // A relative correction must still refer to the review it was sent against.
  if (interruptedCorrection && interruptedCorrection.text !== text && proposal && result.proposal
    && onlyAddsActions(proposal.review.actions, result.proposal.review.actions)) {
    answer = { kind: "clarification", context: thread.context ?? {}, choices: thread.choices, manualViews: thread.manualViews,
      message: "Your earlier message is still waiting for a reply. Retry it or choose Keep previous proposal, then send this additional change again." };
  }
  const nextProposal = answer.proposal ? {
    ...answer.proposal,
    commandId: answer.proposal.review.digest === proposal?.review.digest ? proposal.commandId : createCommandId(),
  } : answer.clearProposal ? undefined : proposal;
  const newMessages: Message[] = [];
  if (!refresh) newMessages.push({ role: "user", content: text });
  if (!refresh || !answer.proposal || answer.proposal.review.digest !== thread.proposal?.review.digest)
    newMessages.push({ role: "assistant", content: answer.message });
  // Answering a side question does not settle an earlier correction, even
  // when the side question also had to be retried after leaving the week.
  const unanswered = nextProposal && !answer.proposal && interruptedCorrection?.text !== text ? interruptedCorrection : undefined;
  const awaitingCorrection = Boolean(nextProposal && !answer.proposal && (answer.awaitingCorrection || thread.awaitingCorrection));
  return {
    thread: {
      messages: [...thread.messages, ...newMessages].slice(-80), context: answer.context,
      choices: answer.choices, manualViews: answer.manualViews, proposal: nextProposal, unanswered,
      awaitingCorrection: awaitingCorrection || undefined,
    },
    approvedDigest: answer.proposal?.review.digest,
  };
}

export function appliedThread(thread: Thread, proposal: Proposal, document: KitchenDocument): Thread {
  const context = appliedContext(thread.context, proposal.review, document);
  const content = "Applied to your kitchen. " + proposal.changes.join(" ");
  return { context, messages: [...thread.messages, { role: "assistant" as const, content }].slice(-80) };
}

export function resolvedCorrection(thread: Thread, discard: boolean): Thread {
  const context = thread.context && { ...thread.context, clarification: undefined, choices: undefined, choiceRevision: undefined };
  const content = discard ? "Proposal discarded." : "Kept the previous proposal.";
  return { context, proposal: discard ? undefined : thread.proposal,
    messages: [...thread.messages, { role: "assistant" as const, content }].slice(-80) };
}
