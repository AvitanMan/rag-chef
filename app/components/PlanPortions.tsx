"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { dateLabel } from "../lib/date-label";
import type { KitchenCommandSender } from "../lib/kitchen-commands";
import { DINNER_AMOUNT_LIMITS, type PlannedMeal } from "../lib/kitchen-types";
import { previewDinnerPortions } from "../lib/portion-preview";
import type { ShoppingDelta } from "../lib/quantities";
import { shoppingChangeText } from "../lib/shopping-change-text";
import { usePantryPreview, type PreviewKitchen } from "../lib/use-pantry-preview";

function DinnerChanges({ changes }: { changes: ShoppingDelta[] }) {
  return <ul>{changes.map(row => <li key={row.key}>
    {shoppingChangeText(row)}
    {!row.needsReview && !row.after && <strong> · Now covered</strong>}
    {!row.needsReview && row.added && <strong> · {row.added} more needed</strong>}
  </li>)}</ul>;
}

export function PlanPortions({ meal, kitchen, today, command, children }: {
  meal: PlannedMeal; kitchen: PreviewKitchen; today?: string; command: KitchenCommandSender; children: ReactNode;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<{ mealId: string; unit: string; text: string } | null>(null);
  const [rejected, setRejected] = useState(false);
  const guard = usePantryPreview(kitchen, { active: Boolean(draft), finishOnNavigate: true });
  const unit = meal.baseServings ? "servings" : "batches";
  const original = meal[unit] ?? meal.baseServings ?? 1;
  const locked = meal.locked || meal.status === "cooked";
  const replaced = draft && (draft.mealId !== meal.id || draft.unit !== unit || locked);
  const value = !draft || replaced ? String(original) : draft.text;
  const amount = Number(value);
  const { min, max, step } = DINNER_AMOUNT_LIMITS[unit];
  const invalid = amount < min || amount > max || !Number.isInteger((amount - min) / step);
  const preview = draft && !invalid && !guard.changed && !replaced && today
    ? previewDinnerPortions(kitchen.state, meal.date, amount, today) : null;

  const canQueue = preview && guard.error && !navigator.onLine && (kitchen.saveState === "saved" || kitchen.saveState === "offline");

  function reset() {
    setDraft(null);
    setRejected(false);
    guard.review();
    if (locked) document.getElementById(`dinner-${meal.date}`)?.focus();
    else input.current?.focus();
  }

  function apply() {
    if (!preview || !kitchen.isCurrent(kitchen.state)) return;
    if (command({ type: "ChangeDinnerAmounts", date: meal.date, expectedMealId: meal.id, patch: preview.patch })) reset();
    else setRejected(true);
  }

  function save() {
    setRejected(false);
    // Explicit offline saves still use the durable command and its revision check on reconnect.
    if (canQueue && !navigator.onLine) apply();
    else void guard.confirm(apply);
  }

  return <>
    <div className="agenda-portions">
      <div className="meal-amounts">
        <label>{meal.baseServings ? "Cook for" : "Recipe batches"}
          <input type="number" ref={input} min={min} max={max} step={step} required
            aria-label={`${meal.baseServings ? "Servings" : "Batches"} ${dateLabel(meal.date)}`}
            disabled={locked || !today} readOnly={guard.checking || Boolean(replaced)}
            value={value} aria-invalid={invalid} aria-describedby={draft ? id : undefined}
            onChange={event => {
              if (!draft) guard.review();
              setRejected(false);
              const text = event.target.value;
              setDraft(Number(text) === original ? null : { mealId: meal.id, unit, text });
            }}
            onKeyDown={event => {
              if (event.key === "Escape" && draft) { event.preventDefault(); reset(); }
            }} />
          {meal.baseServings && <span>servings</span>}
        </label>
      </div>
      {!draft && children}
    </div>
    {draft && <section className="portion-review" aria-label={`Review portions for ${meal.title}`}>
      <div id={id} aria-live="polite">
        {replaced ? <p role="alert">This dinner changed or was locked. Start a new edit on the current dinner.</p>
          : guard.changed ? <p role="alert">The saved week changed. Review the latest amounts before saving.</p>
          : invalid ? <p role="alert">{meal.baseServings ? "Enter 1 to 100 whole servings." : "Enter 0.25 to 20 batches in steps of 0.25."}</p>
          : preview ? <>
            <h3>{meal.title} · {unit === "servings" ? "Servings" : "Batches"} {original} → {amount}</h3>
            <div className="portion-breakdown">
              <div><strong>Weekly Shopping</strong>
                {preview.shopping.length ? <ul>{preview.shopping.map(row => <li key={row.key}>{shoppingChangeText(row)}</li>)}</ul>
                  : <p>No change to the weekly list.</p>}
              </div>
              {preview.dinners.map(dinner => <div key={dinner.date}>
                <strong>{dateLabel(dinner.date)} · {dinner.title}</strong>
                <DinnerChanges changes={dinner.changes} />
              </div>)}
            </div>
            {preview.needsReview && <p>Check ingredient amounts before shopping. Some quantities are uncertain.</p>}
          </> : <p>These amounts are already saved.</p>}
      </div>
      {preview && (guard.error || rejected) && <p role="alert">
        {rejected ? "The change could not be applied. Check pending kitchen changes and try again."
          : canQueue ? "You're offline. Save in this browser to sync when you reconnect, or cancel." : guard.error}
      </p>}
      <div className="portion-actions">
        <button type="button" className="secondary-button" onClick={reset}>Cancel</button>
        {!replaced && guard.changed && <button type="button" className="primary-button" onClick={() => { guard.review(); input.current?.focus(); }}>Review updated week</button>}
        {preview && <button type="button" className="primary-button" disabled={guard.checking || guard.saving} onClick={save}>
          {guard.checking ? "Checking…" : canQueue ? "Save offline" : "Save portions"}
        </button>}
      </div>
    </section>}
  </>;
}
