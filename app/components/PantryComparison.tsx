"use client";

import { useRef, useState } from "react";
import { dateLabel } from "../lib/date-label";
import type { DinnerCandidateOptions } from "../lib/dinner-candidates";
import type { PlannedMeal } from "../lib/kitchen-types";
import { previewPantryChoices } from "../lib/pantry-previews";
import { formatMeasure, parseMeasure, type ShoppingDelta } from "../lib/quantities";
import { recipePlacementProblem } from "../lib/recipe-comparison";
import type { Recipe } from "../lib/recipe-types";
import { usePantryPreview, type PreviewKitchen } from "../lib/use-pantry-preview";
import { Modal } from "./Modal";

export type ComparisonOptions = Omit<DinnerCandidateOptions, "kitchen" | "recipes" | "plannedMeal"> & {
  kitchen: PreviewKitchen;
  choose: (date: string, recipe: Recipe, meal: PlannedMeal, expectedId: string | null) => boolean;
};

function Purchases({ shopping, needsReview, other }: { shopping: ShoppingDelta[]; needsReview: boolean; other: ShoppingDelta[] }) {
  const extra = shopping.filter(row => row.added);
  const alternative = other.filter(row => row.added);
  const unit = alternative.length === 1 && alternative[0].added ? parseMeasure(alternative[0].added)?.unit : null;
  return <div className="pantry-extra">
    <strong>Extra to buy</strong>
    {extra.map(row => <p key={row.key}>{row.name} · {row.added}</p>)}
    {!extra.length && !needsReview && <p>{unit ? `${alternative[0].name} · ${formatMeasure(0, unit)}` : "Nothing extra"}</p>}
    {needsReview && <p>Review {shopping.filter(row => row.needsReview).map(row => row.name).join(", ") || "ingredient amounts"} before shopping.</p>}
  </div>;
}

export function PantryComparison({ options, first, alternatives, trigger, close }: {
  options: ComparisonOptions; first: Recipe; alternatives: Recipe[]; trigger: HTMLButtonElement; close: () => void;
}) {
  const returnFocus = useRef(trigger);
  const heading = useRef<HTMLHeadingElement>(null);
  const [second, setSecond] = useState(alternatives[0]);
  const [date, setDate] = useState(options.date);
  const [portions, setPortions] = useState(String(options.portions ?? ""));
  const [incompletePortions, setIncompletePortions] = useState(false);
  const [error, setError] = useState("");
  const guard = usePantryPreview(options.kitchen);
  const valid = !incompletePortions && /^\d{4}-\d\d-\d\d$/.test(date) && (!portions || (Number.isInteger(+portions) && +portions >= 1 && +portions <= 100));
  const recipes = [first, second];
  const result = valid ? previewPantryChoices({
    ...options, kitchen: options.kitchen.state, date, portions: portions ? Number(portions) : null, recipes,
  }) : null;
  return <Modal label="Compare dinners" close={close} returnFocus={returnFocus} initialFocus={heading} className="kitchen-modal-backdrop pantry-compare-backdrop">
    <section className="panel kitchen-modal pantry-compare">
      <header><h2 tabIndex={-1} ref={heading}>Compare dinners</h2>
        <button className="text-button" onClick={close}>Close</button></header>
      <p>Each option uses what’s left after the other dinners that week.</p>
      <fieldset disabled={guard.checking}>
        <label>Dinner date<input type="date" min="0001-01-01" max="9999-12-31" value={date} required onChange={e => setDate(e.target.value)} /></label>
        <label>Portions<input type="number" min="1" max="100" step="1" placeholder="Recipe default" value={portions} onChange={e => {
          setIncompletePortions(e.target.validity.badInput);
          setPortions(e.target.value);
        }} /></label>
        {alternatives.length > 1 && <label>Compare with<select value={second.id} onChange={e => setSecond(alternatives.find(recipe => recipe.id === e.target.value)!)}>
          {alternatives.map(recipe => <option key={recipe.id} value={recipe.id}>{recipe.title}</option>)}
        </select></label>}
      </fieldset>
      {guard.changed && <div role="alert" className="pantry-batch-conflict">
        <p>The saved kitchen changed. Check the updated options before choosing.</p>
        <button className="secondary-button" onClick={guard.review}>Review updated options</button>
      </div>}
      {(guard.error || error) && <p className="field-error" role="alert">{guard.error || error}</p>}
      <div aria-live="polite">
        {!result ? <p>Enter a date and 1–100 portions, or clear portions to use each recipe’s default.</p>
          : result.protectedDinner ? <p>{result.current.title} is locked or cooked. Pick another day.</p>
          : <>
            <p><strong>{dateLabel(date)}</strong>{result.current && <> · Choosing a dinner replaces {result.current.title}.</>}</p>
            <div className="pantry-options">{recipes.map((recipe, index) => {
              const choice = result.choices[index];
              const meal = choice?.candidate.meal;
              const review = meal && recipePlacementProblem(result.current, meal.recipe);
              const title = review ? result.current.title : recipe.title;
              return <section key={recipe.id} aria-label={title}>
                <h3>{title}</h3>
                {review ? <p>{review}</p> : choice && meal ? <>
                  <p>{meal.baseServings ? `${meal.servings} ${meal.servings === 1 ? "portion" : "portions"}` : "1 batch · portions unknown"}</p>
                  <Purchases {...choice} other={result.choices[1 - index]?.shopping ?? []} />
                  <button className="primary-button" disabled={guard.changed || guard.checking || guard.saving} onClick={() => {
                    setError("");
                    void guard.confirm(() => {
                      if (!options.choose(date, recipe, meal, result.expectedId)) setError("Could not save this dinner. Check the kitchen and try again.");
                    });
                  }}>{result.current ? "Replace with" : "Choose"} {recipe.title}</button>
                </> : <p>Unavailable for this day with your current picks and requirements.</p>}
              </section>;
            })}</div>
          </>}
      </div>
      {guard.saving && <p role="status">Saving the previous change…</p>}
      {guard.checking && <p role="status">Checking the saved kitchen…</p>}
    </section>
  </Modal>;
}
