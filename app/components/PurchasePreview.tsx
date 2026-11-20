"use client";

import { useState } from "react";
import type { KitchenState } from "../lib/kitchen-types";
import type { ShoppingItem } from "../lib/quantities";
import { parseMeasure } from "../lib/quantities";
import { purchaseDraftProblems, purchasePreviewProblem, type PurchaseDraft } from "../lib/shopping-purchases";
import { Modal } from "./Modal";
import { pantryLocationLabel, suggestPantryLocation, withPantryLocation } from "../lib/pantry-location";
import { PantryLocationSelect } from "./PantryLocationSelect";
import { dateLabel } from "./WeeklyKitchenViews";

export function PurchasePreview({ items, state, week, today, close, confirm }: {
  items: ShoppingItem[]; state: KitchenState; week: string; today: string;
  close: () => void; confirm: (drafts: PurchaseDraft[]) => boolean | string;
}) {
  const [drafts, setDrafts] = useState<PurchaseDraft[]>(() => items.map((item) => withPantryLocation<PurchaseDraft>({ key: item.key, name: item.name,
    cycleId: state.shoppingCycles?.[item.key], measure: parseMeasure(item.measure) ? item.measure : "", pantryId: crypto.randomUUID() },
    suggestPantryLocation(item.name))));
  const [dateErrors, setDateErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState("");
  const error = purchasePreviewProblem(state, week, today, drafts) || (drafts.some((draft) => dateErrors[draft.key]) ? "Review the use-by dates below." : "");
  function updateDate(key: string, input: HTMLInputElement) {
    setSubmitError("");
    const value = input.value;
    // Partial date segments can have value="" without triggering React onChange.
    const problem = input.validity.valid ? "" : "Enter a complete, valid use-by date, or clear the date.";
    setDateErrors((errors) => ({ ...errors, [key]: problem }));
    setDrafts((rows) => rows.map((row) => row.key === key ? { ...row, useBy: value } : row));
  }
  return <Modal className="kitchen-modal-backdrop purchase-review-backdrop" label="Add bought items to pantry" close={close}>
    <form className="panel kitchen-modal pantry-import-modal purchase-review" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const submitted: PurchaseDraft[] = [];
      for (const draft of drafts) {
        const input = form.elements.namedItem(`useBy-${draft.pantryId}`) as HTMLInputElement | null;
        if (!input || !input.validity.valid) return;
        submitted.push({ ...draft, useBy: input.value });
      }
      if (!purchasePreviewProblem(state, week, today, submitted)) {
        const result = confirm(submitted);
        if (typeof result === "string") setSubmitError(result);
        else setSubmitError(result ? "" : "Purchase additions were not applied. Your choices are kept. Resolve pending kitchen changes and try again.");
      }
    }}>
      <header>
        <h2>Review your purchases</h2>
        <p>Enter the amount you bought. Each item becomes a separate Pantry batch.</p>
      </header>
      <div className="pantry-import-rows purchase-review-rows" role="region" aria-label="Purchased ingredients" tabIndex={0}>
        {drafts.map((draft) => {
          const item = items.find((item) => item.key === draft.key)!;
          const problems = purchaseDraftProblems(draft), dateError = problems.useBy || dateErrors[draft.key];
          const amountErrorId = `purchase-amount-${draft.pantryId}`, dateErrorId = `purchase-date-${draft.pantryId}`;
          const listAmountId = `purchase-list-${draft.pantryId}`;
          const locationLabel = pantryLocationLabel(draft.location);
          const useByLabel = draft.useBy && !dateError && dateLabel(draft.useBy, { month: "short", day: "numeric", year: "numeric" });
          const batchSummary = useByLabel ? `${locationLabel}, use by ${useByLabel}` : locationLabel;
          return <div className="purchase-preview-row" key={draft.key}>
            <strong className="purchase-name">{draft.name}</strong>
            <div className="purchase-list-amount" id={listAmountId}><small>On weekly list</small>{" "}<span>{item.measure}</span></div>
            <label className="purchase-bought-amount">Amount bought<input aria-label={`Amount bought ${draft.name}`} value={draft.measure} maxLength={160} placeholder="Unknown amount"
              aria-invalid={Boolean(problems.measure)} aria-describedby={problems.measure ? amountErrorId : listAmountId}
              onChange={(event) => { setSubmitError(""); setDrafts((rows) => rows.map((row) => row.key === draft.key ? { ...row, measure: event.target.value } : row)); }} />
              {problems.measure && <small className="field-error" id={amountErrorId} role="alert">{problems.measure}</small>}</label>
            <details className="purchase-batch-details" onToggle={(event) => {
              if ((dateError || problems.location) && !event.currentTarget.open) event.currentTarget.open = true;
            }}>
              <summary aria-label={`Batch details for ${draft.name}, ${batchSummary}`}><span>Batch details</span>{" "}<span className="purchase-batch-summary">{batchSummary}</span></summary>
              <div className="purchase-batch-fields">
                <PantryLocationSelect label={`Location for ${draft.name}`} value={draft.location}
                  onChange={location => { setSubmitError(""); setDrafts(rows => rows.map(row => row.key === draft.key ? withPantryLocation(row, location) : row)); }} />
                {problems.location && <small className="field-error" role="alert">{problems.location}</small>}
                <label className="purchase-date">Use by (optional)<input type="date" name={`useBy-${draft.pantryId}`} aria-label={`Use by ${draft.name}`} value={draft.useBy ?? ""} min="0001-01-01" max="9999-12-31"
                  aria-invalid={Boolean(dateError)} aria-describedby={dateError ? dateErrorId : undefined}
                  onChange={(event) => updateDate(draft.key, event.currentTarget)}
                  onInput={(event) => updateDate(draft.key, event.currentTarget)}
                  onInvalid={(event) => {
                    const input = event.currentTarget;
                    const details = input.closest("details");
                    if (details) details.open = true;
                    updateDate(draft.key, input);
                  }} />
                  {dateError && <small className="field-error" id={dateErrorId} role="alert">{dateError}</small>}</label>
              </div>
            </details>
            <button type="button" className="text-button purchase-skip" aria-label={`Skip purchased ${draft.name}`} onClick={() => { setSubmitError(""); setDrafts((rows) => rows.filter((row) => row.key !== draft.key)); }}>Skip item</button>
            {draft.useBy && !dateError && draft.useBy < today && <small className="purchase-note">Past entered use-by date. This batch won’t count toward available stock.</small>}
            {item.preparationNote && <p className="purchase-note quantity-note">{item.preparationNote}</p>}
            {!problems.measure && !parseMeasure(draft.measure) && <small className="purchase-note">Unknown or note-only amounts are kept for review and won’t be subtracted from shopping.</small>}
          </div>;
        })}
      </div>
      <footer>{error && <p className="field-error" role="alert">{error}</p>}{submitError && <p className="field-error" role="alert">{submitError}</p>}<div className="modal-actions"><button type="button" className="secondary-button" onClick={close}>Cancel</button><button type="submit" className="primary-button" disabled={Boolean(error)}>Confirm pantry additions</button></div></footer>
    </form>
  </Modal>;
}
