import { applyKitchenCommand } from "./kitchen-commands";
import { weekStart } from "./kitchen-state";
import { DINNER_AMOUNT_LIMITS, type KitchenState } from "./kitchen-types";
import { allocateStockForMeals, buildShoppingList, shoppingListDelta, type ShoppingDelta } from "./quantities";
import { mealsForShoppingWeek } from "./shopping-purchases";

export function previewDinnerPortions(state: KitchenState, date: string, amount: number, today: string) {
  const saved = state.meals[date];
  if (!saved) return null;
  const unit = saved.baseServings ? "servings" : "batches";
  const { min, max, step } = DINNER_AMOUNT_LIMITS[unit];
  if (amount < min || amount > max || !Number.isInteger((amount - min) / step) || amount === saved[unit]) return null;

  // Run the same immutable edit as confirmation, including any invalidated citrus choices.
  const patch = unit === "servings" ? { servings: amount } : { batches: amount };
  const draft = applyKitchenCommand(state, { type: "ChangeDinnerAmounts", date, expectedMealId: saved.id,
    patch, commandId: "preview-portions", expectedRevision: 0 }, { revision: 0 });
  if (draft === state) return null;

  const week = weekStart(date);
  const before = mealsForShoppingWeek(state.meals, week);
  const after = mealsForShoppingWeek(draft.meals, week);
  const shopping = shoppingListDelta(before, after, state.pantry, today);
  let needsReview = shopping.some(row => row.needsReview);

  // Each night starts with the balance left by earlier dinners in that version of the week.
  const previous = allocateStockForMeals(before, state.pantry, today).allocations;
  const proposed = allocateStockForMeals(after, state.pantry, today).allocations;
  const dinners: { date: string; title: string; changes: ShoppingDelta[] }[] = [];
  for (const [index, { date: day }] of proposed.entries()) {
    if (day < date) continue;
    const dinner = draft.meals[day];
    const oldStock = previous[index - 1]?.pantry ?? state.pantry;
    const newStock = proposed[index - 1]?.pantry ?? state.pantry;
    const changes = shoppingListDelta([state.meals[day]], [dinner], oldStock, today, newStock);
    if (changes.length) dinners.push({ date: day, title: dinner.title, changes });
    needsReview ||= changes.some(row => row.needsReview);
    // A fixed, unmeasured override stays uncertain even when it has no delta.
    if (day === date) needsReview ||= buildShoppingList([dinner], newStock, today).some(row => row.needsReview);
  }
  return { patch, meal: draft.meals[date], shopping, dinners, needsReview };
}
