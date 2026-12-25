"use client";

import { useEffect, useRef } from "react";
import type { PlannedMeal } from "../lib/kitchen-types";
import { pantryDeductionAmounts, type dinnerCompletionPreview } from "../lib/pantry-browser";
import { pantryLocationLabel } from "../lib/pantry-location";
import { dateLabel } from "../lib/date-label";

export function DinnerCompletionReview({ meal, preview, valid, deduct, deductionsChanged, setDeduct, confirm, cancel, cancelLabel, pending = false, retry, error }: {
  meal: PlannedMeal;
  preview: ReturnType<typeof dinnerCompletionPreview>;
  valid: boolean;
  deduct: boolean;
  deductionsChanged: boolean;
  setDeduct: (value: boolean) => void;
  confirm: () => void;
  cancel: () => void;
  cancelLabel: string;
  pending?: boolean;
  retry: () => void;
  error?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Plan opens a native dialog in its parent effect. Cooking already has one open.
    queueMicrotask(() => heading.current?.focus({ preventScroll: true }));
  }, []);

  const hasDeductions = preview.deductions.length > 0;
  const showDeductions = deduct && hasDeductions;
  let outcome = showDeductions ? "Pantry deductions selected." : "Pantry stays as entered.";
  if (deductionsChanged) {
    outcome = hasDeductions ? "Pantry changed. Select deductions again to review the updated batches, or keep Pantry as entered."
      : "Pantry changed. There’s no measured stock left to deduct.";
  }
  return <section className="completion-review planned-completion" aria-label="Complete dinner">
    <div className="completion-body">
      <h2 ref={heading} tabIndex={-1}>{meal.title}</h2>
      <p>Marking dinner cooked clears its remaining shopping needs. You can undo this afterward.</p>
      {!valid && !pending && <p role="alert">This dinner changed. Return to the current dinner before completing it.</p>}
      {hasDeductions ? <label className="deduct-checkbox">
        <input type="checkbox" checked={deduct} disabled={pending || !valid} onChange={event => setDeduct(event.target.checked)} />
        Deduct pantry amounts
      </label> : <p>No compatible, measured pantry stock to deduct.</p>}
      {showDeductions && <ul className="completion-deductions" aria-label="Pantry deductions">
        {preview.deductions.map(item => {
          const { used, left } = pantryDeductionAmounts(item);
          return <li className="completion-deduction" key={item.pantryId}>
            <div className="completion-batch">
              <strong>{item.name}{item.batchNumber && `, Batch ${item.batchNumber}`}</strong>
              <small>
                <span>{pantryLocationLabel(item.location)}</span>{" "}
                <span>{item.useBy ? <>Use by <time dateTime={item.useBy}>{dateLabel(item.useBy, { month: "short", day: "numeric", year: "numeric" })}</time></> : "No date entered"}</span>
              </small>
            </div>
            <dl className="completion-amounts">
              <div><dt>Use</dt><dd>{used ?? "Amount needs review"}</dd></div>
              <div><dt>Left</dt><dd>{left}</dd></div>
            </dl>
          </li>;
        })}
      </ul>}
      {preview.notes.map((note, index) => <p className="quantity-note" key={index}>{note}</p>)}
      {pending && <p role="status">Keeping your completion safe. If saving is unavailable, keep this session open and retry.</p>}
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
    <div className="completion-controls">
      <p className="completion-outcome" role="status">{outcome}</p>
      <div className="completion-buttons">
        <button className="secondary-button" disabled={pending} onClick={cancel}>{cancelLabel}</button>
        {pending ? <button className="primary-button" onClick={retry}>Retry save</button>
          : deductionsChanged ? <button className="primary-button" disabled={!valid} onClick={() => setDeduct(false)}>Keep pantry as entered</button>
          : <button className="primary-button" disabled={!valid} onClick={confirm}>Mark dinner cooked</button>}
      </div>
    </div>
  </section>;
}
