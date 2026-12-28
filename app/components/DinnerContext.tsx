"use client";

import { DINNER_AMOUNT_LIMITS, mealScale, type PlannedMeal } from "../lib/kitchen-types";
import type { Recipe } from "../lib/recipe-types";
import { ValidatedInput } from "./ValidatedInput";
import { dateLabel } from "../lib/date-label";

interface DinnerContextProps {
  date: string;
  hasSelectedDate: boolean;
  hydrated: boolean;
  meal?: PlannedMeal;
  pinnedRecipe: Recipe | null;
  previewPortions: string;
  onDateChange: (date: string) => void;
  onPortionsChange: (value: string) => void;
}

export function DinnerContext({
  date, hasSelectedDate, hydrated, meal, pinnedRecipe, previewPortions, onDateChange, onPortionsChange,
}: DinnerContextProps) {
  const unit = meal && !meal.baseServings ? "batches" : "servings";
  const value = meal ? meal[unit] ?? "" : previewPortions;
  const servings = meal ? meal.servings : previewPortions;
  const amountLabel = servings ? `${servings} servings` : meal ? `${mealScale(meal)} recipe batches` : "source quantities";
  // An invalid draft belongs to one dinner and unit, even if the next dinner has the same amount.
  const inputKey = meal ? `${meal.id}:${unit}` : `preview:${pinnedRecipe?.id ?? "discovery"}`;

  return (
    <details className="dinner-context panel" open={hasSelectedDate && !meal ? true : undefined}>
      <summary>Dinner day and portions <span>{hydrated ? dateLabel(date) : "Choose a dinner day"}, {amountLabel}</span></summary>
      <section aria-label="Dinner context" className="dinner-context-fields">
        <label>Dinner day<input type="date" aria-label="Dinner day" value={date}
          onChange={event => { if (event.target.value) onDateChange(event.target.value); }} /></label>
        <label>{unit === "batches" ? "Recipe batches" : "Cook for"}<ValidatedInput
          key={inputKey}
          type="number"
          aria-label="Chef portions"
          {...DINNER_AMOUNT_LIMITS[unit]}
          allowEmpty={!meal}
          placeholder="Source portions"
          disabled={Boolean(meal?.locked || meal?.status === "cooked")}
          value={value}
          onCommit={onPortionsChange}
        /></label>
        {pinnedRecipe && !pinnedRecipe.servings && <p className="quantity-note">Yield unknown. Use recipe batches in dinner amounts.</p>}
      </section>
    </details>
  );
}
