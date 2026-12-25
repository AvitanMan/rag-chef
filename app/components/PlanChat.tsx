"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePlanChat, type PlanChatOptions } from "../lib/use-plan-chat";
import { Modal } from "./Modal";
import { dateLabel } from "../lib/date-label";

const phoneQuery = "(max-width: 1050px)";
function subscribeLayout(listener: () => void) {
  const query = window.matchMedia(phoneQuery);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function PlanChat({ retryKitchen, openView, ...options }: PlanChatOptions & {
  openView: (view: "plan" | "pantry" | "shopping" | "recipes") => void;
  retryKitchen?: () => void;
}) {
  const { week, ready } = options;
  const {
    thread, draft, setDraft, notice, outgoing, storageIssue, busy, proposal, paused, needsRefresh,
    send, apply, applyDisabled, closeCorrection, stopReply,
  } = usePlanChat(options);
  const [open, setOpen] = useState(false);
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const small = useSyncExternalStore(subscribeLayout, () => window.matchMedia(phoneQuery).matches, () => false);
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [thread, busy, open]);

  function resolveCorrection(discard: boolean) {
    if (closeCorrection(discard)) input.current?.focus();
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
          <button className="primary-button" disabled={applyDisabled} onClick={() => void apply()}>
            {thread.pending ? "Check save" : "Apply changes"}</button>
          {paused && !thread.pending && <button className="secondary-button" disabled={!!busy} onClick={() => resolveCorrection(false)}>Keep previous proposal</button>}
          {needsRefresh && !paused && !thread.pending && <button className="secondary-button" disabled={disabled} onClick={() => void send("", true)}>Refresh preview</button>}
          <button className="text-button" disabled={Boolean(busy || thread.pending)} onClick={() => resolveCorrection(true)}>Discard</button>
        </div>
      </section>}
    </div>
    <div className="plan-chat-compose">
      {busy && <div className="plan-chat-progress"><p role="status">{busy === "turn" ? "Chef is checking your week…" : "Saving changes…"}</p>
        {busy === "turn" && outgoing && <button className="text-button" onClick={stopReply}>Stop reply</button>}</div>}
      {notice && <p role="alert">{notice}</p>}
      {thread.unanswered && !busy && !proposal && <p role="status">Your message is waiting. Send it again to ask Chef.</p>}
      {thread.unanswered && !busy && thread.unanswered.text !== draft.trim() && <button className="secondary-button" disabled={disabled}
        onClick={() => void send(thread.unanswered!.text)}>Retry message</button>}
      {storageIssue && <p role="status">This browser couldn’t save the conversation. Keep this tab open.</p>}
      {retryKitchen ? <div className="plan-chat-actions">
        <p role="status">Reconnect to your saved kitchen to continue this conversation.</p>
        <button className="secondary-button" onClick={retryKitchen}>Retry kitchen connection</button>
      </div> : !ready && <p role="status">Finish saving your kitchen to continue chatting.</p>}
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
