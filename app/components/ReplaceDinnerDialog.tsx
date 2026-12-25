"use client";

import { dateLabel } from "../lib/date-label";
import type { DinnerCandidate } from "../lib/dinner-candidates";
import { dinnerSelectionStatus } from "../lib/kitchen-state";
import type { PlannedMeal } from "../lib/kitchen-types";
import { DinnerEstimate } from "./DinnerEstimate";
import { Modal } from "./Modal";

export function ReplaceDinnerDialog({ mode, meals, date, expectedId, title, close, confirm, notice, candidate, previewChanged, unavailable }: {
  mode: "copy" | "candidate";
  meals: Record<string, PlannedMeal>;
  date: string;
  expectedId: string;
  title: string;
  close: () => void;
  confirm: () => void;
  notice?: string;
  candidate?: DinnerCandidate;
  previewChanged?: boolean;
  unavailable?: boolean;
}) {
  const changed = dinnerSelectionStatus(meals, date, expectedId) !== "available";
  return <Modal className="kitchen-modal-backdrop" label="Replace dinner" close={close}>
    <section className="panel kitchen-modal">
      <h2>Replace this dinner?</h2>
      {mode === "copy" ? <>
        <p>{meals[date]?.title} on {dateLabel(date)} will be replaced with {title}.</p>
        {changed && <p>This dinner changed or became protected. Cancel and choose again.</p>}
      </> : <>
        {notice && <p role="alert" className="field-error">{notice}</p>}
        <p>Replace {meals[date]?.title} on {dateLabel(date)} with {candidate?.recipe.title ?? title}?</p>
        {previewChanged && <p role="status">Your kitchen changed. The dinner estimate below has been refreshed; review it before replacing.</p>}
        {candidate && <DinnerEstimate compact {...candidate} />}
        {unavailable && <p role="alert">This choice is no longer available. Keep your current dinner and review the refreshed choices.</p>}
        {changed && <p>This dinner changed or became locked or cooked. Cancel and choose again.</p>}
      </>}
      <div className="modal-actions">
        <button className="secondary-button" onClick={close}>Keep current dinner</button>
        <button className="primary-button" disabled={changed || unavailable} onClick={confirm}>Replace dinner</button>
      </div>
    </section>
  </Modal>;
}
