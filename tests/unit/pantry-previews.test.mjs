import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "pantry-previews" });
after(sources.dispose);
const { previewPantryBatch, previewPantryChoices } = await sources.import("app/lib/pantry-previews.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const { normalizeConstraints } = await sources.import("app/lib/recipe-constraints.ts");
const { EMPTY_KITCHEN } = await sources.import("app/lib/kitchen-types.ts");
const { shoppingForWeek } = await sources.import("app/lib/shopping-purchases.ts");
const { applyKitchenCommand } = await sources.import("app/lib/kitchen-commands.ts");
const monday = "2026-11-16", friday = "2026-11-20";
const rice = measure => ({ id: "stock", name: "rice", measure });
const recipe = (id, amount = "200 g", name = "rice") => ({
  id, title: id, image: null, category: "Dinner", cuisine: "Test", servings: 2,
  ingredients: [{ name, measure: amount }], instructions: ["Cook until tender."],
  tags: [], source: { name: "Synthetic", url: "https://example.test/dinner" }, sourceUrl: "https://example.test/dinner",
});
const planned = (date, id) => createPlannedMeal(date, recipe(id), true, { id });
const meals = [planned(friday, "Salmon Bowl"), planned(monday, "Tomato Rice")];
const week = (stocks, dinners) => ({ ...EMPTY_KITCHEN, pantry: stocks, meals: Object.fromEntries(dinners.map(meal => [meal.date, meal])) });

test("batch correction attributes the weekly shortage only to the later dinner without spending stock", () => {
  const state = week([rice("500 g")], meals);
  const original = structuredClone(state);
  const draft = rice("300 g");
  const result = previewPantryBatch(state.pantry, meals, friday, monday, draft);
  assert.deepEqual(result.reservations.map(r => [r.date, r.title, r.reserved, r.changes.map(c => c.after)]), [
    [monday, "Tomato Rice", "200 g", []], [friday, "Salmon Bowl", "100 g", ["100 g"]],
  ]);
  assert.deepEqual(result.shopping.map(c => [c.name, c.before, c.after]), [["rice", null, "100 g"]]);
  assert.equal(result.needsReview, false);
  const command = { type: "ReplacePantryBatch", snapshot: state.pantry[0], replacement: draft, expectedRevision: 7, commandId: "correct" };
  const changed = applyKitchenCommand(state, command, { revision: 7 });
  assert.deepEqual(shoppingForWeek(changed, monday, monday).map(r => r.measure), ["100 g"]);
  const undo = { type: "UndoPantryBatch", change: { before: command.snapshot, after: draft }, expectedRevision: 8, commandId: "undo" };
  assert.deepEqual(applyKitchenCommand(changed, undo, { revision: 8 }), original);
  assert.deepEqual(state, original);
});

test("review unmeasured stock and ignore cooked or out-of-week dinners", () => {
  const state = week([rice("500 g")], [...meals, planned("2026-11-23", "Next"), { ...planned("2026-11-17", "Done"), status: "cooked" }]);
  const snapshot = structuredClone(state);
  const result = previewPantryBatch(state.pantry, Object.values(state.meals), monday, monday, rice(""));
  assert.equal(result.needsReview, true);
  assert.equal(result.shopping[0].needsReview, true);
  assert.equal(result.shopping[0].added, null);
  assert.deepEqual(result.reservations.map(r => r.date), [monday, friday]);
  assert.deepEqual(state, snapshot);
});

test("batch changes can affect a dinner that used a different batch, including an earlier date limit", () => {
  const stock = [rice("200 g"), { ...rice("200 g"), id: "other" }];
  const result = previewPantryBatch(stock, meals, monday, monday, { ...rice("200 g"), useBy: "2026-11-15" });
  assert.deepEqual(result.reservations.filter(r => r.changes.length).map(r => r.title), ["Salmon Bowl"]);
  assert.equal(result.shopping[0].after, "200 g");
});

const dishes = [recipe("Pilaf", "150 g"), recipe("Beans", "100 g", "beans")];
function options(amount = "300 g", dinners = [meals[0]]) {
  return { kitchen: week([rice(amount), { id: "tin", name: "beans", measure: "500 g" }], dinners),
    recipes: dishes, today: monday, date: monday, portions: 2, constraints: normalizeConstraints(), metadata: {}, selectedKeys: ["rice", "beans"] };
}
const additions = choices => choices.map(c => c.shopping.map(row => row.added));

test("compare each choice with the same reserved week at both portion sizes and save just the chosen template", () => {
  const args = options();
  const original = structuredClone(args);
  const small = previewPantryChoices(args);
  assert.deepEqual(additions(small.choices), [["50 g"], []]);
  const large = previewPantryChoices({ ...args, portions: 4 });
  assert.deepEqual(additions(large.choices), [["200 g"], []]);
  assert.deepEqual(large.choices.map(c => c.candidate.meal.servings), [4, 4]);
  assert.deepEqual(additions(previewPantryChoices({ ...args, recipes: [dishes[0], recipe("Rice soup", "175 g")] }).choices), [["50 g"], ["75 g"]]);
  const chosen = large.choices[0].candidate.meal;
  const saved = applyKitchenCommand(args.kitchen, { type: "PlaceDinner", meal: { ...chosen, id: "dinner" }, today: monday,
    expectedMealId: large.expectedId, commandId: "place", expectedRevision: 5 }, { revision: 5 });
  assert.deepEqual(saved.meals[friday], meals[0]);
  assert.deepEqual(shoppingForWeek(saved, monday, monday).map(row => row.measure), ["200 g"]);
  assert.deepEqual(args, original);
});

test("exclude an outgoing dinner once, keep protected meals and flag unknown quantities", () => {
  const args = options("300 g", meals);
  const replacing = previewPantryChoices(args);
  assert.equal(replacing.expectedId, meals[1].id);
  assert.deepEqual(additions(replacing.choices), [["50 g"], []]);
  for (const lock of [{ locked: true }, { status: "cooked" }]) {
    const protectedDay = previewPantryChoices(options("300 g", [meals[0], { ...meals[1], ...lock }]));
    assert.equal(protectedDay.protectedDinner, true);
    assert.deepEqual(protectedDay.choices, [null, null]);
  }
  const unknown = previewPantryChoices(options("some"));
  assert.deepEqual(unknown.choices.map(c => c.needsReview), [true, false]);
  assert.equal(unknown.choices[0].shopping[0].added, null);
  assert.deepEqual(additions(previewPantryChoices({ ...args, date: "2026-11-23" }).choices), [[], []]);
});
