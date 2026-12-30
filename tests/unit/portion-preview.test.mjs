import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "portion-preview" });
after(sources.dispose);
const { previewDinnerPortions } = await sources.import("app/lib/portion-preview.ts");
const { applyKitchenCommand } = await sources.import("app/lib/kitchen-commands.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const { EMPTY_KITCHEN } = await sources.import("app/lib/kitchen-types.ts");
const { allocateMealStock } = await sources.import("app/lib/quantities.ts");
const { shoppingForWeek } = await sources.import("app/lib/shopping-purchases.ts");

const monday = "2026-11-16", friday = "2026-11-20";
const rice = { name: "rice", measure: "200 g" };
const recipe = { id: "rice", title: "Tomato Rice", image: null, category: "Dinner", cuisine: "Test", servings: 2,
  ingredients: [rice], instructions: ["Cook until tender."], tags: [],
  source: { name: "Synthetic", url: "https://example.test/dinner" }, sourceUrl: "https://example.test/dinner" };
const first = createPlannedMeal(monday, recipe, true, { id: "first" });
const second = createPlannedMeal(friday, { ...recipe, id: "bowl", title: "Salmon Bowl" }, true, { id: "second" });
const kitchen = (meals, pantry = []) => ({ ...EMPTY_KITCHEN, pantry, meals: Object.fromEntries(meals.map(meal => [meal.date, meal])) });
const stock = [{ id: "stock", name: "rice", measure: "300 g" }];
const amounts = rows => rows.map(({ name, before, after }) => [name, before, after]);
const list = state => shoppingForWeek(state, monday, monday).map(row => [row.name, row.measure]);
function confirm(state, { meal, patch }) {
  const saved = applyKitchenCommand(state, { type: "ChangeDinnerAmounts", date: meal.date, expectedMealId: meal.id,
    patch, commandId: "save", expectedRevision: 7 }, { revision: 7 });
  assert.deepEqual(saved.meals[meal.date], meal);
  return saved;
}

test("reducing Monday's rice from 200 g to 100 g covers Friday and removes the one shared shortage", () => {
  const cooked = { ...first, id: "done", date: "2026-11-17", status: "cooked",
    completion: { id: "done", at: "2026-11-17T12:00:00.000Z", deductions: [] } };
  const nextWeek = { ...first, id: "next", date: "2026-11-23" };
  const state = kitchen([second, cooked, nextWeek, first], stock);
  const original = structuredClone(state);
  const preview = previewDinnerPortions(state, monday, 1, monday);
  assert.deepEqual(preview.patch, { servings: 1 });
  assert.deepEqual(amounts(preview.shopping), [["rice", "100 g", null]]);
  assert.deepEqual(preview.dinners.map(row => [row.date, row.title, amounts(row.changes)]), [
    [friday, "Salmon Bowl", [["rice", "100 g", null]]],
  ]);
  assert.equal(preview.needsReview, false);
  assert.deepEqual(list(state), [["rice", "100 g"]]);
  const saved = confirm(state, preview);
  assert.deepEqual(list(saved), []);
  assert.deepEqual(saved.pantry, original.pantry);
  assert.deepEqual(state, original);
});

test("each dinner loses only its share of the stock and a later edit leaves earlier reservations intact", () => {
  const state = kitchen([second, first], stock);
  const preview = previewDinnerPortions(state, monday, 4, monday);
  assert.deepEqual(amounts(preview.shopping), [["rice", "100 g", "300 g"]]);
  assert.deepEqual(preview.dinners.map(row => [row.date, amounts(row.changes)]), [
    [monday, [["rice", null, "100 g"]]], [friday, [["rice", "100 g", "200 g"]]],
  ]);
  const later = previewDinnerPortions(state, friday, 1, monday);
  assert.deepEqual(later.dinners.map(row => [row.date, amounts(row.changes)]), [[friday, [["rice", "100 g", null]]]]);
});

test("scale captured personal amounts, ignoring later recipe defaults and keeping dinner overrides final", () => {
  const contentHash = "a".repeat(64);
  const personal = measure => ({ contentHash, referenceServings: 2, amounts: [{ ingredientIndex: 0, originalName: "rice", measure }] });
  const meal = createPlannedMeal(monday, { ...recipe, ingredients: [rice, { name: "beans", measure: "120 g" }] },
    true, { id: "custom", contentHash, amounts: personal("150 g") });
  meal.ingredientOverrides = { 1: "40 g" };
  const state = { ...kitchen([meal]), personalRecipeAmounts: { rice: personal("900 g") } };
  const original = structuredClone(state);
  const preview = previewDinnerPortions(state, monday, 3, monday);
  assert.deepEqual(amounts(preview.shopping), [["rice", "150 g", "225 g"]]);
  assert.deepEqual(list(confirm(state, preview)), [["beans", "40 g"], ["rice", "225 g"]]);
  assert.deepEqual(state, original);
});

test("unknown yield uses quarter batches and an unmeasured ingredient remains a review item", () => {
  const batch = { ...recipe, ingredients: [rice, { name: "salt", measure: "to taste" }] };
  delete batch.servings;
  const state = kitchen([createPlannedMeal(monday, batch)]);
  const preview = previewDinnerPortions(state, monday, 0.75, monday);
  assert.deepEqual(preview.patch, { batches: 0.75 });
  assert.equal(preview.meal.servings, null);
  assert.deepEqual(amounts(preview.shopping), [["rice", "200 g", "150 g"], ["salt", "to taste", "to taste"]]);
  assert.equal(preview.needsReview, true);
  assert.equal(preview.shopping[1].needsReview, true);
  assert.equal(preview.shopping[1].added, null);
  assert.equal(preview.dinners[0].changes[1].needsReview, true);
  assert.deepEqual(list(confirm(state, preview)), [["rice", "150 g"], ["salt", "to taste"]]);
  for (const value of [0, 0.3, 20.25]) assert.equal(previewDinnerPortions(state, monday, value, monday), null);
});

test("unmeasured stock cannot be credited or turned into a definite additional purchase", () => {
  const state = kitchen([first, second], [{ ...stock[0], measure: "" }]);
  const preview = previewDinnerPortions(state, monday, 3, monday);
  assert.equal(preview.needsReview, true);
  assert.deepEqual(amounts(preview.shopping), [["rice", "400 g", "500 g"]]);
  assert.equal(preview.shopping[0].added, null);
  assert.equal(preview.shopping[0].needsReview, true);
  assert.equal(preview.dinners[0].changes[0].needsReview, true);
});

test("an unmeasured final override still needs review even when its shopping row does not change", () => {
  const state = kitchen([{ ...first, ingredientOverrides: { 0: "a handful" } }]);
  const preview = previewDinnerPortions(state, monday, 3, monday);
  assert.deepEqual(preview.shopping, []);
  assert.deepEqual(preview.dinners, []);
  assert.equal(preview.needsReview, true);
});

test("a changed citrus amount invalidates its old review exactly as it would on save", () => {
  const meal = createPlannedMeal(monday, { ...recipe, ingredients: [{ name: "lemon juice", measure: "2 tbsp" }] });
  const pantry = [{ id: "fruit", name: "lemons", measure: "2" }];
  const [{ fruit, basis }] = allocateMealStock(meal, pantry, monday).citrusReviews;
  meal.citrusChoices = [{ fruit, basis, count: 1 }];
  const state = kitchen([meal], pantry);
  const preview = previewDinnerPortions(state, monday, 4, monday);
  assert.equal(preview.meal.citrusChoices, undefined);
  assert.equal(preview.needsReview, true);
  assert.equal(meal.citrusChoices.length, 1);
  assert.deepEqual(list(confirm(state, preview)), [["lemon juice", preview.shopping[0].after]]);
});

test("no preview for missing, protected, unchanged or invalid portions", () => {
  for (const meals of [[], [{ ...first, locked: true }], [{ ...first, status: "cooked" }]]) {
    assert.equal(previewDinnerPortions(kitchen(meals), monday, 3, monday), null);
  }
  for (const value of [2, 0, 1.5, 101, Infinity, NaN]) assert.equal(previewDinnerPortions(kitchen([first]), monday, value, monday), null);
});
