import { DINNER_AMOUNT_LIMITS, mealScale, type PlannedMeal } from "./kitchen-types";

/** Preserve the dinner's portion ratio when the original recipe yield changes. */
export function dinnerYieldChange(meal: PlannedMeal, text: string) {
  const baseServings = text.trim() ? Number(text) : null;
  if (baseServings !== null && (!Number.isSafeInteger(baseServings) || baseServings < 1 || baseServings > 10_000)) {
    return { problem: "Enter a whole source yield from 1 to 10000.", patch: null };
  }

  const batches = mealScale(meal);
  const amount = baseServings ? baseServings * batches : batches;
  const limits = DINNER_AMOUNT_LIMITS[baseServings ? "servings" : "batches"];
  const steps = (amount - limits.min) / limits.step;
  const nearest = limits.min + Math.round(steps) * limits.step;
  if (nearest < limits.min || nearest > limits.max || Math.abs(amount - nearest) > 0.000001) {
    const problem = baseServings
      ? "Use a batch size that gives 1–100 whole servings before recording this yield."
      : "Adjust dinner servings to give 0.25–20 batches in quarter-batch increments before clearing the yield.";
    return { problem, patch: null };
  }

  // Round only the edited unit. A known yield can have a fractional batch ratio.
  return {
    problem: "",
    patch: { baseServings, servings: baseServings ? nearest : null, batches: baseServings ? batches : nearest },
  };
}
