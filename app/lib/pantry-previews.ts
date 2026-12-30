import { evaluateDinnerCandidates, type DinnerCandidateOptions } from "./dinner-candidates";
import { dinnerSelectionStatus, weekStart } from "./kitchen-state";
import type { PantryStock, PlannedMeal } from "./kitchen-types";
import { pantryDeductionAmounts } from "./pantry-browser";
import { allocateStockForMeals, pantryAmountDetails, shoppingListDelta } from "./quantities";
import { mealsForShoppingWeek } from "./shopping-purchases";

/** Compare each dinner with the balance left by earlier dinners, exactly as Shopping does.
 * The weekly total is calculated separately because some purchases cover several meals. */
export function previewPantryBatch(pantry: PantryStock[], meals: PlannedMeal[], week: string, today: string, draft: PantryStock) {
  const start = weekStart(week);
  const dinners = meals.filter(meal => meal.status !== "cooked" && weekStart(meal.date) === start);
  const next = pantry.map(stock => stock.id === draft.id ? draft : stock);
  const before = allocateStockForMeals(dinners, pantry, today).allocations;
  const after = allocateStockForMeals(dinners, next, today).allocations;
  const reservations = after.map((allocation, index) => {
    const meal = dinners.find(item => item.id === allocation.mealId)!;
    const deduction = allocation.deductions.find(item => item.pantryId === draft.id);
    const changes = shoppingListDelta([meal], [meal], before[index - 1]?.pantry ?? pantry, today, after[index - 1]?.pantry ?? next);
    return { date: meal.date, title: meal.title, reserved: deduction ? pantryDeductionAmounts(deduction).used : null, changes };
  });
  const shopping = shoppingListDelta(dinners, dinners, pantry, today, next);
  return { reservations, shopping, needsReview: pantryAmountDetails(draft.measure, draft.name).kind === "unknown"
    || shopping.some(change => change.needsReview) };
}

/** Compare against the rest of this week. Neither the outgoing meal nor the other
 * option gets to spend stock in a candidate's preview. Keep the requested card order. */
export function previewPantryChoices(options: DinnerCandidateOptions) {
  const { kitchen, date, today, recipes } = options;
  const current = kitchen.meals[date];
  const expectedId = current?.id ?? null;
  const protectedDinner = dinnerSelectionStatus(kitchen.meals, date, expectedId) === "protected";
  const otherMeals = mealsForShoppingWeek(kitchen.meals, weekStart(date)).filter(meal => meal.date !== date);
  const candidates = evaluateDinnerCandidates(options);
  const choices = recipes.map(recipe => {
    const candidate = candidates.find(item => item.recipe.id === recipe.id);
    if (!candidate || protectedDinner) return null;
    const shopping = shoppingListDelta(otherMeals, [...otherMeals, candidate.meal], kitchen.pantry, today);
    return { candidate, shopping, needsReview: candidate.readiness.reviewCount > 0 || shopping.some(change => change.needsReview) };
  });
  return { choices, current, expectedId, protectedDinner };
}
