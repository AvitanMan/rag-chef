"use client";

import type { PlannedMeal } from "../lib/kitchen-types";
import type { dinnerCompletionPreview } from "../lib/pantry-browser";
import { pantryLocationLabel } from "../lib/pantry-location";
import { dateLabel } from "./WeeklyKitchenViews";

export function DinnerCompletionReview({ meal, preview, valid, deduct, setDeduct, confirm, cancel, cancelLabel, pending = false, retry, error }: {
  meal: PlannedMeal;
  preview: ReturnType<typeof dinnerCompletionPreview>;
  valid: boolean;
  deduct: boolean;
  setDeduct: (value: boolean) => void;
  confirm: () => void;
  cancel: () => void;
  cancelLabel: string;
  pending?: boolean;
  retry: () => void;
  error?: string;
}) {
  return <section className="completion-review" aria-label="Complete dinner">
    <h2>{meal.title}</h2><p>Dinner finished</p>
    <p>Mark this dinner cooked to remove its remaining needs from shopping. You can undo this afterward.</p>
    {!valid && !pending && <p role="alert">This dinner changed. Return to the current dinner before completing it.</p>}
    <label className="deduct-checkbox"><input type="checkbox" checked={deduct} disabled={pending || !valid} onChange={event => setDeduct(event.target.checked)} />Deduct the matching pantry amounts shown below</label>
    {preview.deductions.length > 0 && <ul className="completion-deductions" aria-label="Pantry deductions">
      {preview.deductions.map(item => <li className="completion-deduction" key={item.pantryId}>
        <div className="completion-batch">
          <strong>{item.name}{item.batchNumber && `, Batch ${item.batchNumber}`}</strong>
          <small>
            <span>{pantryLocationLabel(item.location)}</span>{" "}
            <span>{item.useBy ? <>Use by <time dateTime={item.useBy}>{dateLabel(item.useBy, { month: "short", day: "numeric", year: "numeric" })}</time></> : "No date entered"}</span>
          </small>
        </div>
        <dl className="completion-amounts">
          <div><dt>Before</dt><dd>{item.before}</dd></div>
          <div><dt>Remaining</dt><dd>{item.after}</dd></div>
        </dl>
      </li>)}
    </ul>}
    {preview.notes.map((note, index) => <p className="quantity-note" key={index}>{note}</p>)}
    {!preview.deductions.length && <p>No compatible, measured pantry stock to deduct.</p>}
    {pending && <p role="status">Keeping your completion safe. If saving is unavailable, keep this session open and retry.</p>}
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className="modal-actions"><button className="secondary-button" disabled={pending} onClick={cancel}>{cancelLabel}</button>
      {pending ? <button className="primary-button" onClick={retry}>Retry save</button> : <button className="primary-button" disabled={!valid} onClick={confirm}>Mark dinner cooked</button>}
    </div>
  </section>;
}
