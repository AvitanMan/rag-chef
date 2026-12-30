import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "cooking-receipt" });
after(sources.dispose);
const { cookingReceipt } = await sources.import("app/lib/cooking-receipt");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state");
const { EMPTY_KITCHEN } = await sources.import("app/lib/kitchen-types");
const { completeMeal } = await sources.import("app/lib/quantities");
const { shoppingForWeek, setShoppingItemBought, applyBoughtItems, undoPurchase } = await sources.import("app/lib/shopping-purchases");

const monday = "2026-11-23", tuesday = "2026-11-24", wednesday = "2026-11-25";
const rice = { name: "rice", measure: "200 g" };
const stock = { id: "shelf", name: "rice", measure: "300 g" };
function dinner(date, ingredients = [rice]) {
  return createPlannedMeal(date, { id: "bowl", title: "Rice Bowl", image: null, category: "Dinner", cuisine: "Test", tags: [],
    ingredients, instructions: ["Cook rice."], source: { name: "Synthetic", url: "https://example.test/bowl" },
    sourceUrl: "https://example.test/bowl" }, true, { id: "dinner-" + date });
}
const kitchen = (meals, pantry = [stock]) => ({ ...EMPTY_KITCHEN, pantry, meals: Object.fromEntries(meals.map(m => [m.date, m])) });
const finish = (state, date, deduct = false) => completeMeal(state, date, deduct, date + "T12:00:00.000Z", date);
const amounts = rows => rows.map(({ name, measure }) => [name, measure]);

test("an earlier reservation affects dinner while a later shared ingredient affects the weekly amount", () => {
  const thursday = dinner("2026-11-26", [rice, { name: "eggs", measure: "2" }]);
  const saved = finish(kitchen([thursday, dinner(wednesday), dinner(monday), dinner(tuesday)]), tuesday);
  const { next } = cookingReceipt(saved, saved.meals[tuesday], tuesday);
  assert.equal(next.meal.date, wednesday);
  assert.deepEqual(amounts(next.recorded), [["rice", "300 g"]]);
  assert.deepEqual(amounts(next.dinner), [["rice", "100 g"]]);
  assert.deepEqual(amounts(next.weekly), [["rice", "300 g"]]);
  const week = shoppingForWeek(saved, monday, tuesday);
  assert.equal(week.length, 2);
  assert.deepEqual(next.weekly, week.filter(row => row.mealDates.includes(wednesday)));
  assert.ok(!next.weekly[0].mealDates.includes(tuesday));
});

test("the next planned dinner may be in another week with intervening cooked dinners", () => {
  const sunday = "2026-11-29", following = "2026-11-30", later = "2026-12-01";
  const meals = [dinner(later), dinner(sunday), dinner(monday), dinner(following)];
  const saved = finish(finish(kitchen(meals), following), sunday, true);
  const { next } = cookingReceipt(saved, saved.meals[sunday], sunday);
  assert.equal(next.meal.date, later);
  assert.deepEqual(amounts(next.dinner), [["rice", "100 g"]]);
  assert.deepEqual(next.weekly, shoppingForWeek(saved, following, sunday));
  const done = finish(saved, later);
  assert.equal(cookingReceipt(done, done.meals[sunday], sunday).next, null);
});

test("undoing just the purchase restores the saved shortage on the same cooking receipt", () => {
  const saved = finish(kitchen([dinner(monday), dinner(tuesday)]), monday, true);
  const cooked = saved.meals[monday];
  const original = cookingReceipt(saved, cooked, monday);
  const [{ key }] = original.next.weekly;
  const checked = setShoppingItemBought(saved, key, true, "cycle");
  const bought = applyBoughtItems(checked, monday, monday, [{
    key, cycleId: "cycle", name: "rice", measure: "100 g", pantryId: "extra",
  }], "purchase", monday + "T15:00:00.000Z");
  assert.deepEqual(cookingReceipt(bought, cooked, monday).next.weekly, []);
  const restored = undoPurchase(bought, "purchase");
  assert.deepEqual(cookingReceipt(restored, cooked, monday), original);
});

test("a replaced meal, a missing completion or a second completion cannot revive the original receipt", () => {
  const saved = finish(kitchen([dinner(monday), dinner(tuesday)]), monday);
  const cooked = saved.meals[monday];
  for (const changed of [{ id: "replacement" }, { completion: undefined }, { completion: { ...cooked.completion, id: "second" } }]) {
    const current = kitchen([{ ...cooked, ...changed }, dinner(tuesday)]);
    assert.equal(cookingReceipt(current, cooked, monday), null);
  }
});

test("unknown, incompatible and out-of-date stock cannot be counted as measured coverage", () => {
  const meals = [dinner(monday), dinner(tuesday)];
  for (const batch of [{ measure: "one bag" }, { measure: "1 cup" }, { name: "cooked rice" }, { useBy: monday }]) {
    const saved = finish(kitchen(meals, [{ ...stock, ...batch }]), monday);
    const { next } = cookingReceipt(saved, saved.meals[monday], monday);
    assert.deepEqual(next.recorded, []);
    assert.deepEqual(amounts(next.dinner), [["rice", "200 g"]]);
    assert.deepEqual(next.weekly, shoppingForWeek(saved, monday, monday));
    if (batch.measure) assert.equal(next.dinner[0].needsReview, true);
  }
  for (const measure of ["one bag", "1 cup"]) {
    const saved = finish(kitchen(meals, [{ ...stock, measure: "100 g" }, { ...stock, id: "other", measure }]), monday);
    const { next } = cookingReceipt(saved, saved.meals[monday], monday);
    assert.deepEqual(next.recorded, []);
    assert.deepEqual(amounts(next.dinner), [["rice", "100 g"]]);
    assert.equal(next.dinner[0].needsReview, true);
  }
  const missing = dinner(tuesday);
  delete missing.planningIngredients;
  missing.recipe = null;
  const saved = finish(kitchen([dinner(monday), missing]), monday);
  assert.equal(cookingReceipt(saved, saved.meals[monday], monday).next.hasIngredients, false);
});
