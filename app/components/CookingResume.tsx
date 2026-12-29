"use client";

import type { RefObject } from "react";
import { namedCookingTimers, remainingTimerMs, timerDisplay, type CookingSession } from "../lib/cooking-session";

const priority = { finished: 0, running: 1, paused: 2, idle: 3 };

export function CookingResume({ session, now, resumeButton, resume, discard }: {
  session: CookingSession;
  now: number;
  resumeButton: RefObject<HTMLButtonElement | null>;
  resume: () => void;
  discard: () => void;
}) {
  const timers = namedCookingTimers(session)
    .filter(timer => timer.status !== "idle")
    .sort((a, b) => priority[a.status] - priority[b.status] || (a.endAt ?? 0) - (b.endAt ?? 0));
  const first = timers[0];

  return <section className="inline-confirm session-resume" aria-label="Saved cooking session">
    <div className="resume-progress">
      <h2>{session.recipe.title}</h2>
      <p>Step {session.step + 1} of {session.instructions.length}</p>
      {first && <div className="resume-timers">
        <p className="resume-timer-priority">
          {first.label} {first.status}{first.status !== "finished" && <> · {timerDisplay(remainingTimerMs(first, now))}</>}
        </p>
        {timers.length > 1 && <details>
          <summary>Timers ({timers.length})</summary>
          <ul aria-label="Cooking timers">{timers.map(timer => <li key={timer.id}>
            <span>{timer.label}</span>
            <span>{timer.status} · {timerDisplay(remainingTimerMs(timer, now))}</span>
          </li>)}</ul>
        </details>}
      </div>}
    </div>
    <div className="resume-actions">
      <button ref={resumeButton} className="primary-button" onClick={resume}>Resume cooking</button>
      <button className="text-button" aria-label="Discard cooking session" onClick={event => {
        // Pointer activation in Safari leaves focus on the previous control.
        event.currentTarget.focus({ preventScroll: true });
        discard();
      }}>Discard</button>
    </div>
    <div className="resume-announcements" role="status" aria-atomic="false" aria-relevant="additions">
      {timers.filter(timer => timer.status === "finished").map(timer => <span key={timer.id}>{timer.label} finished. </span>)}
    </div>
  </section>;
}
