import type { ReactNode } from "react";
import { isDinnerFullyCovered } from "../lib/dinner-candidates";
import type { PlannedMeal } from "../lib/kitchen-types";
import { isBasicSeasoning } from "../lib/pantry-recipe-fit";
import { canonicalIngredient, mealPlanningIngredients, type MealReadiness } from "../lib/quantities";

function firstFoodShortages(confirmed: MealReadiness["shopping"], meal?: PlannedMeal) {
  const foods = new Map<string, MealReadiness["shopping"][number]>();
  for (const item of confirmed) {
    const key = canonicalIngredient(item.name);
    if (!isBasicSeasoning(item.name) && !foods.has(key)) foods.set(key, item);
  }
  const ingredients = (meal && mealPlanningIngredients(meal)) ?? [];
  const order = new Set([...ingredients.map(item => canonicalIngredient(item.name)), ...foods.keys()]);
  const result: MealReadiness["shopping"] = [];
  for (const key of order) {
    const item = foods.get(key);
    if (item) result.push(item);
    if (result.length === 2) break;
  }
  return result;
}

/** Comparison and confirmation both show the estimate captured for this dinner. */
export function DinnerEstimate({ readiness, meal, reason, frozenCoverage = [], compact, choice, children }: {
  readiness: MealReadiness;
  meal?: PlannedMeal;
  reason?: string | null;
  frozenCoverage?: string[];
  compact?: boolean;
  choice?: ReactNode;
  children?: ReactNode;
}) {
  const shortages = readiness.shopping;
  const frozenNote = frozenCoverage.length > 0 && <p><strong>Includes frozen stock:</strong> {frozenCoverage.join(", ")}. Check preparation before cooking.</p>;
  const counts = <p>{readiness.coveredCount} covered, {readiness.partialCount} partial, {readiness.missingCount} missing, {readiness.reviewCount} need review</p>;
  const basis = <>
    {meal && <small>{meal.baseServings ? `${meal.servings} servings` : "Yield unknown. Servings cannot be scaled from one recipe batch."}</small>}
    {counts}
    {reason && <p className="dinner-ranking-reason">{reason}</p>}
    <small>After reserving stock for other saved dinners this week. Estimates use the selected day and portions.</small>
    {readiness.personalAmountsApplied && <small>Includes personal amounts scaled for this dinner.</small>}
  </>;
  const rows = shortages.length > 0 && <ul>{shortages.map((item, index) => <li key={index}>
    <strong>{item.name}</strong>: {item.measure}{item.needsReview && item.citrusReview?.status !== "check" && item.chickpeaReview?.form !== null ? ", review amount" : ""}
    {item.preparationNote && <small>{item.preparationNote}</small>}
    {item.notes?.filter(note => note !== item.preparationNote).map(note => <small key={note}>{note}</small>)}
  </li>)}</ul>;
  const covered = isDinnerFullyCovered(readiness);

  if (compact) {
    const confirmed = shortages.filter(item => !item.needsReview);
    const review = shortages.filter(item => item.needsReview);
    const reviewAmount = [...new Set(review.filter(item => item.citrusReview?.status !== "check" && item.chickpeaReview?.form !== null).map(item => item.name))]
      .sort((a, b) => Number(isBasicSeasoning(a)) - Number(isBasicSeasoning(b)));
    const reviewPreparation = [...new Set(review.flatMap(item => item.preparationNote ? [item.preparationNote] : []))];
    const foods = firstFoodShortages(confirmed, meal);
    const shown = foods.length ? foods : confirmed.slice(0, 1);
    const remaining = confirmed.length - shown.length;
    const measured = shown.length ? `Needs ${shown.map(item => `${item.measure} more ${item.name}`).join(" and ")}` : null;
    const leadWithReview = !foods.length && Boolean(measured) && reviewAmount.length > 0 && !isBasicSeasoning(reviewAmount[0]);
    const reviewText = `Review amount: ${reviewAmount.join(", ")}.`;
    const chickpeaChoice = review.find(item => item.chickpeaReview?.form === null);
    const status = covered ? "Known quantities are covered."
      : chickpeaChoice ? `Chickpeas · ${chickpeaChoice.measure}`
      : review.length || readiness.reviewCount ? "Check the amounts for this dinner" : "No measured estimate available.";
    return <div className="recipe-readiness compact-estimate" data-needs-attention={shortages.length > 0 || readiness.reviewCount > 0}>
      <p className="estimate-outcome">{leadWithReview ? reviewText : measured ?? status}
        {leadWithReview && <small>{measured}</small>}
        {remaining > 0 && <small>Plus {remaining} other {remaining === 1 ? "shortage" : "shortages"}.</small>}
      </p>
      {reviewAmount.length > 0 && !leadWithReview && <p>{reviewText}</p>}
      {readiness.reviewCount > 0 && !review.length && <p>{readiness.reviewCount} {readiness.reviewCount === 1 ? "amount needs" : "amounts need"} review.</p>}
      {reviewPreparation.map(note => <p key={note}>{note}</p>)}
      {frozenNote}
      {meal && !meal.baseServings && <p>Yield unknown, one recipe batch</p>}
      {choice}
      <details><summary>Shopping needs ({shortages.length})</summary>
        <strong>Pantry amounts for this dinner</strong>{basis}{rows}{children}
      </details>
    </div>;
  }
  return <div className="recipe-readiness">
    <strong>Pantry amounts for this dinner</strong>{basis}{frozenNote}
    {shortages.length > 0 ? <details><summary>Shopping needs ({shortages.length})</summary>{rows}</details>
      : covered ? <p>Known quantities are covered.</p> : null}
  </div>;
}
