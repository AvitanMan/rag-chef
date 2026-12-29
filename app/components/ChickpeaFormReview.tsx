"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { ChickpeaForm, PantryStock, PlannedMeal } from "../lib/kitchen-types";
import { chickpeaAmountInputProblem } from "../lib/kitchen-validation";
import { pantryLocationLabel } from "../lib/pantry-location";
import { chickpeaCanSize, chickpeaFormMeasure, chickpeaPrepText, type ChickpeaReview } from "../lib/quantities";
import { Modal } from "./Modal";

export type SaveChickpeaChoice = (review: ChickpeaReview, form: ChickpeaForm, useSavedAmount: boolean) => boolean;
export type IdentifyChickpeaBatch = (batch: PantryStock, trigger: HTMLButtonElement, fallbackFocus: () => HTMLElement | null) => void;

export function ChickpeaSoakNote({ meal }: { meal: PlannedMeal }) {
  const drySoak = /^(?:if using (?:dry|dried) chickpeas,\s*(?:wash(?: them)?,? (?:then |and ))?soak(?: them)?|soak (?:the )?(?:dry|dried) chickpeas) for 12 hours\b/i;
  return meal.recipe?.instructions.some(step => step.split(/[.!?]/).some(sentence => drySoak.test(sentence.trim())))
    ? <p>The recipe asks you to soak dry chickpeas for 12 hours before cooking them.</p> : null;
}

const formLabels = { dry: "Dry chickpeas", cooked: "Cooked chickpeas", canned: "Canned chickpeas (15 oz)" } satisfies Record<ChickpeaForm, string>;

export function ChickpeaPreparationNote({ meal, review, form }: { meal: PlannedMeal; review: ChickpeaReview; form: ChickpeaForm | null }) {
  const preparation = chickpeaPrepText(review, form);
  if (preparation) return <p>{preparation}</p>;
  return form === "cooked" ? null : <ChickpeaSoakNote meal={meal} />;
}

export function UnidentifiedChickpeas({ batches, form, identify, fallbackFocus }: {
  batches: PantryStock[]; form: ChickpeaForm | null | undefined; identify: IdentifyChickpeaBatch; fallbackFocus: () => HTMLElement | null;
}) {
  if (!form || !batches.length) return null;
  const canNote = batches.every(batch => chickpeaCanSize(batch) === "15 oz")
    ? "Your 15 oz chickpeas are in Pantry. Enter how many cans you have to count them toward this dinner."
    : "Check the size on the can and how many you have. Record the number of 15 oz cans in Pantry to count them toward this dinner.";
  return <div className="chickpea-batches">
    <p>{form === "canned" ? canNote
      : `Chickpeas in Pantry could cover some of this amount. If they are ${form}, label the batch “${form} chickpeas” to count it.`}</p>
    {batches.map((batch, index) => <button key={batch.id} type="button" className="text-button" onClick={event => identify(batch, event.currentTarget, fallbackFocus)}>
      Identify {batch.name} · {batch.measure || "amount unknown"} in Pantry{batches.length > 1 && ` (${pantryLocationLabel(batch.location)}, batch ${index + 1})`}
    </button>)}
  </div>;
}

export function ChickpeaFormReview({ meal, snapshot, current, save, close, returnFocus }: {
  meal?: PlannedMeal; snapshot: ChickpeaReview; current?: ChickpeaReview;
  save: SaveChickpeaChoice; close: () => void; returnFocus: RefObject<HTMLElement | null>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const groupName = useId();
  const [form, setForm] = useState(snapshot.form);
  const [useSavedAmount, setUseSavedAmount] = useState(Boolean(snapshot.useSavedAmount));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const editable = meal && !meal.locked && meal.status !== "cooked" && current?.basis === snapshot.basis;
  const incompatibleSavedAmount = Boolean(form && snapshot.cannedMeasure && snapshot.savedAmount && chickpeaAmountInputProblem(form, snapshot.savedAmount, snapshot));
  useEffect(() => { if (saved) close(); }, [saved, close]);

  return <Modal className="kitchen-modal-backdrop shopping-review-backdrop" label="Choose chickpea form" initialFocus={heading} returnFocus={returnFocus} close={close}>
    <section className="panel kitchen-modal shopping-ingredient-review">
      <h2 ref={heading} tabIndex={-1}>Choose chickpea form</h2>
      {meal && <p className="review-dinner-context">{meal.title} · <time dateTime={meal.date}>{new Date(`${meal.date}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" })}</time>{meal.servings && ` · ${meal.servings} servings`}</p>}
      {!editable ? <p role="status">{meal?.locked ? "Unlock this dinner in Plan to change its chickpeas."
        : meal?.status === "cooked" ? "This dinner has been cooked."
        : "This dinner changed. Close this review and check the current dinner."}</p> :
        <form className="chickpea-review-form" onSubmit={event => {
          event.preventDefault();
          if (!form) return;
          if (save(snapshot, form, useSavedAmount)) setSaved(true);
          else setError("The dinner changed or could not be saved. Close this review and check the current dinner.");
        }}>
          <fieldset><legend>Which form will you use for this dinner?</legend>
            {(["dry", "cooked", "canned"] as const).map(option => {
              const measure = chickpeaFormMeasure(snapshot, option);
              return measure && <label key={option}>
                <input type="radio" name={groupName} value={option} checked={form === option} onChange={() => {
                  setForm(option); setUseSavedAmount(option === snapshot.form && Boolean(snapshot.useSavedAmount)); setError("");
                }} />
                {formLabels[option]} · {measure}
              </label>;
            })}
          </fieldset>
          <ChickpeaPreparationNote meal={meal} review={snapshot} form={null} />
          {incompatibleSavedAmount ? <p>Your saved amount of {snapshot.savedAmount} is in different units. This choice uses the recipe’s {form === "canned" ? "can count" : "cooked amount"}.</p>
            : snapshot.savedAmount && <label className="chickpea-custom-amount">
              <input type="checkbox" checked={useSavedAmount} disabled={!form} onChange={event => setUseSavedAmount(event.target.checked)} />
              Use my saved amount of {snapshot.savedAmount}{form ? ` for ${form} chickpeas` : " for the form I choose"}
            </label>}
          <button type="submit" className="primary-button" disabled={!form || (form === snapshot.form && useSavedAmount === Boolean(snapshot.useSavedAmount))}>Save chickpea choice</button>
          {error && <p role="alert" className="field-error">{error}</p>}
        </form>}
      <button type="button" className="text-button" onClick={close}>Close</button>
    </section>
  </Modal>;
}
