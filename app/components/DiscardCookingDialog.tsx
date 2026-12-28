"use client";

import { useState } from "react";
import { namedCookingTimers, type CookingSession } from "../lib/cooking-session";
import { Modal } from "./Modal";

export function DiscardCookingDialog({ session, close, confirm }: {
  session: CookingSession;
  close: () => void;
  confirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timers = namedCookingTimers(session).filter(timer =>
    timer.status !== "idle" || timer.id !== "main" || session.timerLabel);

  async function discard() {
    setBusy(true);
    setError("");
    try {
      await confirm();
    } catch {
      setError("Your browser could not discard this session. Your progress is still available. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <Modal className="kitchen-modal-backdrop" label="Discard cooking session" close={() => { if (!busy) close(); }}>
    <section className="panel kitchen-modal discard-cooking">
      <h2>Discard cooking session?</h2>
      <p>You’ll lose your place in <strong>{session.recipe.title}</strong>, step {session.step + 1} of {session.instructions.length}.</p>
      {timers.length > 0 && <p>Discarding also clears {timers.map(timer => timer.label).join(", ")}.</p>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="secondary-button" disabled={busy} onClick={close}>Keep cooking session</button>
        <button className="primary-button" disabled={busy} onClick={discard}>Discard cooking session</button>
      </div>
    </section>
  </Modal>;
}
