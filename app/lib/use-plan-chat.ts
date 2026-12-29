"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppSession } from "./app-session";
import type { ChefProvider } from "./chef-schema";
import type { KitchenDocument } from "./kitchen-types";
import type { PlanChatTurnResponse } from "./plan-chat-contract";
import { answeredTurn, appliedThread, awaitingReply, parseThread, resolvedCorrection, type Thread } from "./plan-chat-thread";

export interface PlanChatOptions {
  week: string;
  revision: number;
  ready: boolean;
  provider: ChefProvider;
  model: string;
  refreshKitchen: (signal?: AbortSignal) => Promise<KitchenDocument | null>;
}

function readThread(storage: Storage, key: string, week: string, fallback: Thread = { messages: [] }): Thread {
  try { return parseThread(storage.getItem(key), week); } catch { return fallback; }
}

export function usePlanChat({ week, revision, ready, provider, model, refreshKitchen }: PlanChatOptions) {
  const { local, storageKey, fetch: kitchenFetch } = useAppSession();
  const key = "rag-chef:plan-chat:v1:" + week;
  const [thread, setThread] = useState(() => readThread(local, key, week));
  const lastStored = useRef(thread);
  const [draft, setDraft] = useState(thread.unanswered?.text ?? "");
  const [notice, setNotice] = useState("");
  const [outgoing, setOutgoing] = useState("");
  const [storageIssue, setStorageIssue] = useState(false);
  const [busy, setBusy] = useState<"turn" | "apply" | null>(null);
  const [approvedPreview, setApprovedPreview] = useState("");
  const active = useRef<AbortController | null>(null);
  const lastRefresh = useRef("");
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

  const send = useCallback(async (message: string, refresh = false) => {
    const text = message.trim();
    if (active.current || !ready || thread.pending || (refresh ? paused : !text)) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy("turn"); setNotice(""); setOutgoing(text);
    try {
      // The message stays recoverable until its reply is saved. A distinct ID
      // also lets another tab supersede a retry of the same wording.
      if (!refresh && !save(awaitingReply(thread, text, crypto.randomUUID()))) return;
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
      const next = answeredTurn(thread, text, refresh, result, () => crypto.randomUUID());
      if (!save(next.thread)) return;
      if (next.approvedDigest !== undefined) setApprovedPreview(next.approvedDigest);
      if (!refresh) setDraft(value => value.trim() === text ? next.thread.unanswered?.text ?? "" : value);
    } catch (error) {
      if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "Could not reach Chef. Try again.");
    } finally {
      if (active.current === controller) { active.current = null; setBusy(null); setOutgoing(""); }
    }
  }, [kitchenFetch, model, paused, provider, ready, refreshKitchen, save, thread, week]);

  // Recompute a restored or outdated preview before enabling its Apply button.
  useEffect(() => {
    if (!needsRefresh || !ready || thread.pending || paused || busy || !proposal) return;
    const version = proposal.review.digest + ":" + revision;
    if (lastRefresh.current === version) return;
    lastRefresh.current = version;
    void send("", true);
  }, [needsRefresh, ready, thread.pending, paused, busy, proposal, revision, send]);

  const applyDisabled = Boolean(busy || !ready || (!thread.pending && (needsRefresh || paused)));
  async function apply() {
    if (!proposal || active.current || applyDisabled) return;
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
      if (!save(appliedThread(thread, proposal, result.document))) return;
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
    if (!save(resolvedCorrection(thread, discard))) return false;
    setDraft(value => value === thread.unanswered?.text ? "" : value);
    setNotice("");
    setApprovedPreview("");
    lastRefresh.current = "";
    return true;
  }

  return {
    thread, draft, setDraft, notice, outgoing, storageIssue, busy, proposal, paused, needsRefresh,
    send, apply, applyDisabled, closeCorrection, stopReply: () => active.current?.abort(),
  };
}
