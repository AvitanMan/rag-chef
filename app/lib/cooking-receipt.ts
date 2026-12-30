import { weekStart } from "./kitchen-state";
import type { KitchenState, PantryStock, PlannedMeal } from "./kitchen-types";
import { groupPantryBatches } from "./pantry-browser";
import { allocateMealStock, allocateStockForMeals, buildShoppingList, formatMeasure, mealPlanningIngredients, type ShoppingItem } from "./quantities";
import { mealsForShoppingWeek, shoppingForWeek } from "./shopping-purchases";

export interface CookingReceipt {
  meal: PlannedMeal;
  next: {
    meal: PlannedMeal;
    hasIngredients: boolean;
    recorded: { name: string; measure: string }[];
    dinner: ShoppingItem[];
    weekly: ShoppingItem[];
  } | null;
}

// Show the physical balance, even if only part of it is needed. Use the
// allocator to identify relevant stock and omit ambiguous group totals.
function recordedStock(meal: PlannedMeal, pantry: PantryStock[], today: string) {
  const { deductions } = allocateMealStock(meal, pantry, today);
  const matched = new Set(deductions.map(item => item.pantryId));
  const date = meal.date > today ? meal.date : today;
  return groupPantryBatches(pantry).flatMap(group => {
    if (group.unknownCount || group.onHand.length !== 1 || !group.batches.some(batch => matched.has(batch.id))
      || group.batches.some(batch => batch.zestedCount || batch.useBy && batch.useBy < date)) return [];
    const [amount] = group.onHand;
    return [{ name: group.name, measure: formatMeasure(amount.quantity, amount.unit) }];
  });
}

/** Pass null while a write is unconfirmed. A retry or replacement on the same
 * date must never give an older completion credit for another cook's save. */
export function cookingReceipt(confirmed: KitchenState | null, completed: PlannedMeal, today: string): CookingReceipt | null {
  const meal = confirmed?.meals[completed.date];
  if (!confirmed || meal?.status !== "cooked" || completed.status !== "cooked" || meal.id !== completed.id
    || !meal.completion?.id || meal.completion.id !== completed.completion?.id) return null;

  const next = Object.values(confirmed.meals).filter(other => other.status === "planned" && other.date > meal.date)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (!next) return { meal, next: null };

  // Shopping allocates in date order within the target week. The dinner
  // filter in Shopping retains the whole week's amounts for shared rows.
  const week = weekStart(next.date);
  const earlier = mealsForShoppingWeek(confirmed.meals, week).filter(other => other.date < next.date);
  const available = allocateStockForMeals(earlier, confirmed.pantry, today).pantry;
  return { meal, next: {
    meal: next,
    hasIngredients: Boolean(mealPlanningIngredients(next)?.length),
    recorded: recordedStock(next, confirmed.pantry, today),
    dinner: buildShoppingList([next], available, today),
    weekly: shoppingForWeek(confirmed, week, today).filter(row => row.mealDates.includes(next.date)),
  } };
}
