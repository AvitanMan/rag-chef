"use client";

import { dateLabel } from "../lib/date-label";
import { dinnerYieldChange } from "../lib/dinner-amounts";
import type { DinnerAmountsPatch } from "../lib/kitchen-commands";
import { mealScale, type PlannedMeal } from "../lib/kitchen-types";
import { chickpeaAmountInputProblem, measureInputProblem } from "../lib/kitchen-validation";
import { chickpeaOptionText, dinnerChickpeaReviews, ingredientMeasureText, mealAmountLabel, resolvedMealIngredients } from "../lib/quantities";
import { ValidatedInput } from "./ValidatedInput";

export function DinnerAmounts({ meal, patch, focusIndexes }: {
  meal: PlannedMeal; patch: (patch: DinnerAmountsPatch) => void; focusIndexes?: number[];
}) {
  const date = meal.date;
  const immutable = meal.locked || meal.status === "cooked";
  if (!meal.recipe) return null;
  const baseline = { ...meal, ingredientOverrides: {} };
  const sourceIngredients = meal.recipe.ingredients;
  const ingredients = resolvedMealIngredients(baseline);
  const chickpeaReviews = dinnerChickpeaReviews(meal);

  function ingredientField(index: number, focused: boolean) {
    const ingredient = ingredients[index];
    const source = sourceIngredients[index];
    const chickpea = chickpeaReviews.find(review => review.ingredientIndex === index);
    const form = chickpea?.form;
    if (chickpea && !form) return <div key={index} className="chickpea-choice">
      <strong>Chickpeas</strong><p>{chickpeaOptionText(chickpea)}. Choose a form in your saved dinner or in Shopping before editing its amount.</p>
    </div>;
    const override = !chickpea || chickpea.useSavedAmount ? meal.ingredientOverrides[String(index)] : undefined;
    const lineLabel = focused && (focusIndexes?.length ?? 0) > 1 ? `Line ${index + 1}` : "";
    const fieldId = `shopping-ingredient-source-${index}`;
    const showBasis = !focused || (!ingredient.needsReview && (mealScale(meal) !== 1 || meal.personalAmountIndices?.includes(index)));
    return <label key={index}>
      {focused
        ? <><span className="review-source" id={fieldId}>{lineLabel || "Recipe line"} · {source.name}{source.measure && ` · ${source.measure}`}</span>
            <span>Amount for this dinner</span></>
        : ingredient.name}
      {showBasis && <small>{mealAmountLabel(baseline, index)}. Baseline: {ingredientMeasureText(ingredient) || "Amount needs review"}</small>}
      <ValidatedInput validate={form && chickpea ? value => chickpeaAmountInputProblem(form, value, chickpea) : measureInputProblem} value={override ?? ""} resetKey={form ?? undefined}
        placeholder={ingredient.measure || "Amount needs review"} aria-label={focused ? `Amount for this dinner, ${ingredient.name}${lineLabel ? `, ${lineLabel}` : ""}` : `${ingredient.name} amount ${dateLabel(date)}`}
        aria-describedby={focused ? fieldId : undefined} disabled={immutable} onCommit={value => {
          const overrides = { ...meal.ingredientOverrides };
          if (value.trim()) overrides[String(index)] = value;
          else delete overrides[String(index)];
          patch({ ingredientOverrides: overrides, ...(chickpea ? { expectedChickpeaBasis: chickpea.basis } : {}) });
        }} />
      {override !== undefined && <small>Dinner override (final amount for this dinner)</small>}
      {!focused && source && ingredient.name !== source.name && <small>Source: {source.measure} {source.name}</small>}
    </label>;
  }

  const allAmounts = <>
    <label>Original recipe servings (if known)<ValidatedInput type="number" min={1} max={10000} step={1} allowEmpty
      validate={text => dinnerYieldChange(meal, text).problem}
      resetKey={meal.baseServings ? `servings:${meal.servings}` : `batches:${meal.batches}`} placeholder="Unknown"
      aria-label={`Original servings ${dateLabel(date)}`} value={meal.baseServings ?? ""} disabled={immutable} onCommit={text => {
        const change = dinnerYieldChange(meal, text);
        if (change.patch) patch(change.patch);
      }} /></label>
    <p>{meal.baseServings ? "Amounts scale to your serving count." : "Servings are unknown, so quantities use recipe batches."} Enter a final amount below to correct any ingredient. Source wording stays unchanged.</p>
    {ingredients.map((_, index) => !focusIndexes?.includes(index) && ingredientField(index, false))}
  </>;
  return <section className="dinner-amount-editor">
    {immutable && <p className="quantity-note" role="status">This dinner is {meal.status === "cooked" ? "cooked" : "locked"}; its saved amounts cannot be edited.</p>}
    {focusIndexes ? <>
      {focusIndexes.map(index => ingredientField(index, true))}
      {!immutable && <p className="review-live-hint">Shopping updates as you edit.</p>}
      <details className="review-all-amounts"><summary>All dinner amounts</summary>{allAmounts}</details>
    </> : allAmounts}
  </section>;
}
