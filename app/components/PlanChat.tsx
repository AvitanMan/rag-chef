"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAppSession } from "../lib/app-session";
import type { KitchenDocument } from "../lib/kitchen-types";
import type { ChefProvider } from "../lib/chef-schema";
import { planChatActionId, type PlanChatTurnResponse } from "../lib/plan-chat-contract";
import { Modal } from "./Modal";
import { dateLabel } from "./WeeklyKitchenViews";

type Message = { role: "user" | "assistant"; content: string };
type Proposal = NonNullable<PlanChatTurnResponse["proposal"]> & { commandId: string };
type ReviewActions = Proposal["review"]["actions"];
type UnansweredTurn = { id: string; text: string };
type Thread = {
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

function readThread(storage: Storage, key: string, week: string, fallback: Thread = { messages: [] }): Thread {
  let raw: string | null;
  try { raw = storage.getItem(key); } catch { return fallback; }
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

const phoneQuery = "(max-width: 1050px)";
function subscribeLayout(listener: () => void) {
  const query = window.matchMedia(phoneQuery);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function PlanChat({ week, revision, ready, provider, model, refreshKitchen, openView }: {
  week: string; revision: number; ready: boolean; provider: ChefProvider; model: string;
  openView: (view: "plan" | "pantry" | "shopping" | "recipes") => void;
  refreshKitchen: (signal?: AbortSignal) => Promise<KitchenDocument | null>;
}) {
  const { local, storageKey, fetch: kitchenFetch } = useAppSession();
  const key = "rag-chef:plan-chat:v1:" + week;
  const [thread, setThread] = useState(() => readThread(local, key, week));
  const lastStored = useRef(thread);
  const [draft, setDraft] = useState(thread.unanswered?.text ?? "");
  const [notice, setNotice] = useState("");
  const [outgoing, setOutgoing] = useState("");
  const [storageIssue, setStorageIssue] = useState(false);
  const [busy, setBusy] = useState<"turn" | "apply" | null>(null);
  const [open, setOpen] = useState(false);
  const [approvedPreview, setApprovedPreview] = useState("");
  const active = useRef<AbortController | null>(null);
  const lastRefresh = useRef("");
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const small = useSyncExternalStore(subscribeLayout, () => window.matchMedia(phoneQuery).matches, () => false);
  const proposal = thread.proposal;
  const paused = Boolean(thread.unanswered || thread.interruptedCorrection || thread.awaitingCorrection);
  const needsRefresh = !!proposal && (proposal.review.digest !== approvedPreview || proposal.review.expectedRevision !== revision);

  // Two tabs may review the same week. Keep the newer conversation and receipt
  // when another tab finishes a turn while this one is waiting for a response.
  const syncOtherTab = useCallback(() => {
    const previous = lastStored.current;
    const stored = readThread(local, key, week, previous);
    if (JSON.stringify(stored) === JSON.stringify(previous)) return false;
    lastStored.current = stored;
    active.current?.abort();
    setDraft(value => !value || value === previous.unanswered?.text ? stored.unanswered?.text ?? "" : value);
    setThread(stored);
    setApprovedPreview("");
    lastRefresh.current = "";
    setNotice("This conversation was updated in another tab.");
    return true;
  }, [local, key, week]);

  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey(key)) syncOtherTab();
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [key, storageKey, syncOtherTab]);

  const save = useCallback((next: Thread) => {
    if (syncOtherTab()) return false;
    try {
      const json = JSON.stringify(next);
      local.setItem(key, json);
      lastStored.current = next;
      setStorageIssue(false);
    } catch {
      if (next.pending) {
        setNotice("Your changes are still in review. Allow browser storage or free up space, then choose Apply changes again.");
        return false;
      }
      setStorageIssue(true);
    }
    setThread(next);
    return true;
  }, [key, local, syncOtherTab]);

  useEffect(() => () => { active.current?.abort(); lastRefresh.current = ""; }, []);
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [thread, busy, open]);

  const send = useCallback(async (message: string, refresh = false) => {
    const text = message.trim();
    if (active.current || !ready || thread.pending || (refresh ? paused : !text)) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy("turn"); setNotice(""); setOutgoing(text);
    try {
      // The message stays recoverable until its reply is saved. A distinct ID
      // also lets another tab supersede a retry of the same wording.
      const interruptedCorrection = thread.interruptedCorrection
        ?? (proposal && thread.unanswered?.text !== text ? thread.unanswered : undefined);
      if (!refresh && !save({ ...thread, interruptedCorrection, unanswered: { id: crypto.randomUUID(), text } })) return;
      const current = await refreshKitchen(controller.signal);
      if (!current) throw new Error("Reconnect and finish saving the kitchen, then try again.");
      const response = await kitchenFetch("/api/kitchen/plan-chat/turn", {
        method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ week, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          expectedRevision: current.revision, provider, model, message: text, refresh,
          history: thread.messages.slice(-6).map(turn => ({ role: turn.role, content: turn.content.slice(0, 1000) })),
          context: thread.context, proposal: thread.proposal?.review }),
      });
      const result = await response.json() as PlanChatTurnResponse & { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message || "Chef could not load this week. Try again.");
      if (controller.signal.aborted) return;
      let answer: PlanChatTurnResponse = result;
      // A relative correction must still refer to the review it was sent against.
      if (interruptedCorrection && interruptedCorrection.text !== text && proposal && result.proposal
        && onlyAddsActions(proposal.review.actions, result.proposal.review.actions)) {
        answer = { kind: "clarification", context: thread.context ?? {}, choices: thread.choices, manualViews: thread.manualViews,
          message: "Your earlier message is still waiting for a reply. Retry it or choose Keep previous proposal, then send this additional change again." };
      }
      const nextProposal = answer.proposal ? { ...answer.proposal, commandId: answer.proposal.review.digest === thread.proposal?.review.digest ? thread.proposal.commandId : crypto.randomUUID() }
        : answer.clearProposal ? undefined : thread.proposal;
      const newMessages: Message[] = [];
      if (!refresh) newMessages.push({ role: "user", content: text });
      if (!refresh || !answer.proposal || answer.proposal.review.digest !== thread.proposal?.review.digest)
        newMessages.push({ role: "assistant", content: answer.message });
      // Answering a side question does not settle an earlier correction, even
      // when the side question also had to be retried after leaving the week.
      const unanswered = nextProposal && !answer.proposal && interruptedCorrection?.text !== text ? interruptedCorrection : undefined;
      const awaitingCorrection = Boolean(nextProposal && !answer.proposal && (answer.awaitingCorrection || thread.awaitingCorrection));
      if (!save({ messages: [...thread.messages, ...newMessages].slice(-80), context: answer.context,
        choices: answer.choices, manualViews: answer.manualViews, proposal: nextProposal, unanswered, awaitingCorrection: awaitingCorrection || undefined })) return;
      if (answer.proposal) setApprovedPreview(answer.proposal.review.digest);
      if (!refresh) setDraft(value => value.trim() === text ? unanswered?.text ?? "" : value);
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "Could not reach Chef. Try again.");
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null); setOutgoing(""); }
    }
  }, [kitchenFetch, model, paused, proposal, provider, ready, refreshKitchen, save, thread, week]);

  // Recompute a restored or outdated preview before enabling its Apply button.
  useEffect(() => {
    if (!needsRefresh || !ready || thread.pending || paused || busy || !proposal) return;
    const version = proposal.review.digest + ":" + revision;
    if (lastRefresh.current === version) return;
    lastRefresh.current = version;
    void send("", true);
  }, [needsRefresh, ready, thread.pending, paused, busy, proposal, revision, send]);

  async function apply() {
    if (!proposal || active.current || !ready || (!thread.pending && (needsRefresh || paused))) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy("apply"); setNotice("");
    // Save the exact reviewed request and ID before a possibly interrupted write.
    try {
      if (thread.pending) {
        if (syncOtherTab()) return;
      } else if (!save({ ...thread, pending: true })) return;
      const response = await kitchenFetch("/api/kitchen/plan-chat/apply", {
        method: "POST", headers: { "content-type": "application/json" },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        body: JSON.stringify({ review: proposal.review, commandId: proposal.commandId }),
      });
      const result = await response.json() as { commandId?: string; document?: KitchenDocument; error?: { message?: string } };
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if ([400, 401, 403, 409, 422].includes(response.status)) {
          if (!save({ ...thread, pending: false })) return;
          setApprovedPreview(""); lastRefresh.current = "";
          setNotice(result.error?.message || "This preview needs to be reviewed again.");
          await refreshKitchen(controller.signal);
          return;
        }
        throw new Error("Save unconfirmed");
      }
      if (result.commandId !== proposal.commandId || !result.document || !Number.isSafeInteger(result.document.revision)) throw new Error("Missing receipt");
      const context = appliedContext(thread.context, proposal.review, result.document);
      if (!save({ context, messages: [...thread.messages, { role: "assistant" as const,
        content: "Applied to your kitchen. " + proposal.changes.join(" ") }].slice(-80) })) return;
      setApprovedPreview("");
      if (!await refreshKitchen(controller.signal) && !controller.signal.aborted)
        setNotice("Saved. Reconnect to refresh the weekly plan.");
    } catch {
      if (!controller.signal.aborted) setNotice("The save is unconfirmed. Retry to check the same change.");
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null); }
    }
  }

  function closeCorrection(discard: boolean) {
    const context = thread.context && { ...thread.context, clarification: undefined, choices: undefined, choiceRevision: undefined };
    const content = discard ? "Proposal discarded." : "Kept the previous proposal.";
    if (!save({ context, proposal: discard ? undefined : proposal,
      messages: [...thread.messages, { role: "assistant" as const, content }].slice(-80) })) return;
    setDraft(value => value === thread.unanswered?.text ? "" : value);
    setNotice("");
    setApprovedPreview("");
    lastRefresh.current = "";
    input.current?.focus();
  }

  const disabled = Boolean(busy || thread.pending || !ready);
  const completions = proposal?.review.actions.filter(action => action.kind === "complete") ?? [];
  const body = <section className="plan-conversation" aria-label="Plan chat">
    <header className="plan-chat-heading"><div><h2>Plan with Chef</h2><p>Week of {dateLabel(week, { month: "short", day: "numeric" })}</p></div>
      {small && <button className="text-button" onClick={() => setOpen(false)} aria-label="Close Plan chat">Close</button>}</header>
    <div className="plan-chat-scroll" ref={transcript}>
      {!thread.messages.length && <p className="plan-chat-intro">Ask about a dinner or groceries, or tell Chef what you’d like to change.</p>}
      <div role="log" aria-label="Conversation with Chef" aria-live="polite">
        {thread.messages.map((turn, index) => <div key={index} className={"plan-message " + turn.role}>
          <strong>{turn.role === "user" ? "You" : "Chef"}</strong><p>{turn.content}</p></div>)}
        {(outgoing || thread.unanswered) && <div className="plan-message user"><strong>You</strong><p>{outgoing || thread.unanswered?.text}</p></div>}
      </div>
      {thread.choices?.map(choice => <button key={choice} className="secondary-button plan-chat-choice" disabled={disabled} onClick={() => void send(choice)}>{choice}</button>)}
      {thread.manualViews?.map(view => <button key={view} className="secondary-button plan-chat-choice" disabled={!!busy}
        onClick={() => { setOpen(false); openView(view); }}>Open {view === "plan" ? "weekly plan" : view}</button>)}
      {proposal && <section className="plan-chat-review" aria-label="Proposed changes"><h3>Review changes</h3>
        <ul>{proposal.changes.map((line, index) => <li key={index}>{line}</li>)}</ul>
        <h4>Weekly shopping</h4>{proposal.shopping.length
          ? <ul>{proposal.shopping.map((line, index) => <li key={index}>{line}</li>)}</ul> : <p>Same grocery amounts.</p>}
        {completions.map(completion => <label key={completion.date}><input type="checkbox" checked={!!completion.deductStock} disabled={disabled}
          onChange={event => void send(event.target.checked ? `Deduct matching pantry stock for the dinner on ${completion.date}`
            : `Mark the dinner on ${completion.date} cooked without deducting pantry stock`)} />
          Deduct matching pantry stock{completions.length > 1 ? ` for ${dateLabel(completion.date)}` : ""}</label>)}
        {thread.pending && !busy && <p role="status">Check the receipt to confirm this save.</p>}
        {paused && !busy && !thread.pending && <p role="status">{thread.unanswered
          ? "Apply is paused. Send your message again or keep the previous proposal."
          : "Apply is paused. Reply to Chef or keep the previous proposal."}</p>}
        <div className="plan-chat-actions">
          <button className="primary-button" disabled={Boolean(busy || !ready || (!thread.pending && (needsRefresh || paused)))} onClick={() => void apply()}>
            {thread.pending ? "Check save" : "Apply changes"}</button>
          {paused && !thread.pending && <button className="secondary-button" disabled={!!busy} onClick={() => closeCorrection(false)}>Keep previous proposal</button>}
          {needsRefresh && !paused && !thread.pending && <button className="secondary-button" disabled={disabled} onClick={() => void send("", true)}>Refresh preview</button>}
          <button className="text-button" disabled={Boolean(busy || thread.pending)} onClick={() => closeCorrection(true)}>Discard</button>
        </div>
      </section>}
    </div>
    <div className="plan-chat-compose">
      {busy && <div className="plan-chat-progress"><p role="status">{busy === "turn" ? "Chef is checking your week…" : "Saving changes…"}</p>
        {busy === "turn" && outgoing && <button className="text-button" onClick={() => active.current?.abort()}>Stop reply</button>}</div>}
      {notice && <p role="alert">{notice}</p>}
      {thread.unanswered && !busy && !proposal && <p role="status">Your message is waiting. Send it again to ask Chef.</p>}
      {thread.unanswered && !busy && thread.unanswered.text !== draft.trim() && <button className="secondary-button" disabled={disabled}
        onClick={() => void send(thread.unanswered!.text)}>Retry message</button>}
      {storageIssue && <p role="status">This browser couldn’t save the conversation. Keep this tab open.</p>}
      {!ready && <p role="status">Finish saving your kitchen to continue chatting.</p>}
      <form onSubmit={event => { event.preventDefault(); void send(draft); }}>
        <label htmlFor="plan-chat-input">Message Chef</label>
        <textarea id="plan-chat-input" ref={input} rows={2} maxLength={1000} value={draft}
          placeholder="What do I need to buy this week?" onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft); } }} />
        <button className="primary-button" type="submit" disabled={disabled || !draft.trim()}>Send</button>
      </form>
    </div>
  </section>;

  return small ? <div className="plan-chat-mobile"><button className="secondary-button" onClick={() => setOpen(true)}>Chat with Chef</button>
    {open && <Modal className="plan-chat-dialog" label="Plan with Chef" close={() => setOpen(false)}>{body}</Modal>}</div>
    : <aside className="plan-chat-side">{body}</aside>;
}
