import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "plan-chat-actions" });
after(() => sources.dispose());
const { buildPlanChatPreview, parsePlanChatActions } = await sources.import("app/lib/plan-chat-actions");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state");

const week = "2026-11-23", today = "2026-11-26", friday = "2026-11-27";
const recipe = (id, title) => ({ id, title, servings: 2, ingredients: [{ name: "rice", measure: "200 g" }],
  instructions: ["Cook rice."], category: "Dinner", cuisine: "Test", tags: [], image: null,
  source: { name: "Test kitchen", url: "https://example.com" }, sourceUrl: "https://example.com" });
const recipes = [recipe("tomato", "Tomato Rice"), recipe("salmon", "Salmon Bowl"), recipe("pilaf", "Rice Pilaf")];
function kitchen() {
  return { schemaVersion: 2, migratedLegacy: true, meals: {
    [today]: createPlannedMeal(today, recipes[0]), [friday]: createPlannedMeal(friday, recipes[1]),
  }, pantry: [{ id: "rice", name: "rice", measure: "300 g" }], shoppingChecked: {} };
}
function preview(state, actions, options = {}) {
  return buildPlanChatPreview({ state, actions, week, today, recipes, seed: "ticket", occurredAt: today + "T12:00:00.000Z",
    metadataByRecipeId: {}, contentHashesByRecipeId: {}, ...options });
}

test("purchase records the reviewed actual amount and produces the remaining shared shortage", () => {
  const state = kitchen(), before = structuredClone(state);
  const checked = preview(state, [{ kind: "check", name: "rice", bought: true }]);
  assert.deepEqual(checked.next.pantry, state.pantry);
  assert.equal(checked.next.shoppingPurchases, undefined);
  const original = preview(state, [{ kind: "purchase", name: "rice", measure: "100 g" }]);
  assert.deepEqual(original.shoppingDelta.map(d => [d.before, d.after]), [["100 g", null]]);
  const actions = [{ kind: "purchase", name: "rice", measure: "75 g" }];
  const revised = preview(state, actions);
  assert.deepEqual(state, before);
  assert.deepEqual(preview(state, actions), revised);
  assert.deepEqual(revised.next.pantry.map(p => p.measure), ["300 g", "75 g"]);
  assert.equal(revised.next.shoppingPurchases.length, 1);
  assert.deepEqual(revised.shoppingDelta.map(d => [d.name, d.before, d.after]), [["rice", "100 g", "25 g"]]);
});

test("Undo reopens an automatically checked shortage but preserves a separate or newer Bought check", async () => {
  const { shoppingForWeek, setShoppingItemBought, undoPurchase } = await sources.import("app/lib/shopping-purchases");
  const state = kitchen();
  const [{ key }] = shoppingForWeek(state, week, today);
  const buy = input => preview(input, [{ kind: "purchase", name: "rice", measure: "30 g" }]).next;
  const purchased = buy(state);
  const receipt = purchased.shoppingPurchases[0];
  assert.equal(purchased.shoppingChecked[key], true);
  const restored = undoPurchase(purchased, receipt.id);
  assert.deepEqual(restored.pantry, state.pantry);
  assert.deepEqual(restored.shoppingChecked, state.shoppingChecked);
  assert.equal(undoPurchase(restored, receipt.id), restored);
  assert.equal(purchased.shoppingChecked[key], true);

  const checked = setShoppingItemBought(state, key, true, "before");
  const after = setShoppingItemBought(setShoppingItemBought(purchased, key, false, ""), key, true, "after");
  for (const separate of [buy(checked), after]) {
    const undone = undoPurchase(separate, receipt.id);
    assert.deepEqual(undone.pantry, state.pantry);
    assert.deepEqual(undone.shoppingChecked, checked.shoppingChecked);
    assert.deepEqual(undone.shoppingCycles, separate.shoppingCycles);
  }
});

test("Undo of a repeat purchase leaves the previous receipt and Bought status intact", async () => {
  const { undoPurchase } = await sources.import("app/lib/shopping-purchases");
  const actions = [{ kind: "purchase", name: "rice", measure: "30 g" }];
  const state = kitchen();
  const first = preview(state, actions).next;
  // The batch was used, so the original shortage has returned on the same row.
  const used = { ...first, pantry: state.pantry };
  const second = preview(used, actions, { seed: "repeat" }).next;
  assert.equal(second.shoppingPurchases.length, 2);
  const restored = undoPurchase(second, second.shoppingPurchases[1].id);
  assert.deepEqual(restored.shoppingPurchases, first.shoppingPurchases);
  assert.deepEqual(restored.shoppingChecked, first.shoppingChecked);
  assert.deepEqual(restored.pantry, state.pantry);
});

test("placing or filling dinners reopens only a returning purchased shortage in the preview", async () => {
  const { shoppingForWeek } = await sources.import("app/lib/shopping-purchases");
  for (const action of [{ kind: "place", date: today, recipeId: "tomato" }, { kind: "fill" }]) {
    const state = { ...kitchen(), meals: {}, pantry: [] };
    const [row] = shoppingForWeek(preview(state, [action]).next, week, today);
    state.shoppingChecked[row.key] = true;
    state.shoppingCycles = { [row.key]: "first" };
    state.shoppingPurchases = [{ id: "old", week, at: today + "T12:00:00.000Z", items: [
      { key: row.key, cycleId: "first", pantry: { id: "used", name: row.name, measure: row.measure } },
    ] }];
    const before = structuredClone(state);
    const result = preview(state, [action]);
    assert.equal(Boolean(result.next.shoppingChecked[row.key]), false, action.kind);
    assert.deepEqual(result.next.shoppingPurchases, state.shoppingPurchases);
    assert.deepEqual(state, before);
    assert.deepEqual(preview(state, [action]), result);
  }
});

test("room in the calendar, saved identities and protection for move, swap and resize", () => {
  const state = kitchen(), before = structuredClone(state);
  const empty = "2026-11-28";
  const moved = preview(state, [{ kind: "move", from: today, to: empty }]).next.meals;
  assert.equal(moved[today], undefined);
  assert.deepEqual(moved[empty], { ...state.meals[today], date: empty });
  assert.throws(() => preview(state, [{ kind: "move", from: today, to: friday }]), error => {
    assert.equal(error.choices[0].actions[0].kind, "swap");
    return true;
  });
  const swap = { kind: "swap", from: today, to: friday };
  const revised = preview(state, [swap, { kind: "resize", date: friday, portions: 3 }]);
  assert.equal(revised.next.meals[friday].id, state.meals[today].id);
  assert.equal(revised.next.meals[today].id, state.meals[friday].id);
  assert.equal(revised.next.meals[friday].servings, 3);
  assert.deepEqual(revised.shoppingDelta.map(row => row.after), ["200 g"]);
  assert.deepEqual(state, before);
  for (const guarded of [{ locked: true }, { status: "cooked", completion: { id: "cooked", at: today + "T12:00:00.000Z", deductions: [] } }]) {
    const guardedState = { ...state, meals: { ...state.meals, [friday]: { ...state.meals[friday], ...guarded } } };
    assert.throws(() => preview(guardedState, [{ kind: "pantry_add", name: "lentils", measure: "20 g" }, swap]), /locked|already cooked/);
    assert.deepEqual(guardedState.pantry, before.pantry);
  }
});

test("a batch clarification preserves the full request and resolves only the chosen batch", () => {
  const state = kitchen();
  state.pantry.push({ id: "second", name: "raw rice", measure: "100 g", location: "freezer" });
  const actions = [{ kind: "pantry_set", name: "rice", measure: "250 g" }, { kind: "remove", date: friday }];
  assert.throws(() => preview(state, actions), error => {
    assert.equal(error.choices.length, 2);
    assert.match(error.choices[1].label, /freezer/);
    const selected = preview(state, error.choices[1].actions);
    assert.deepEqual(selected.next.pantry.map(p => p.measure), ["300 g", "250 g"]);
    assert.equal(selected.next.meals[friday], undefined);
    return true;
  });
  assert.throws(() => preview(state, [{ ...actions[0], name: "cooked rice", batchId: "second" }]), /no matching/);
});

test("catalog placement checks exclusions and preserves captured personal amounts; fill replays the same choices", () => {
  const state = kitchen(), date = "2026-11-28";
  state.personalRecipeAmounts = { pilaf: { contentHash: "a".repeat(64), referenceServings: 2,
    amounts: [{ ingredientIndex: 0, originalName: "rice", measure: "150 g" }] } };
  const action = { kind: "place", date, recipeId: "pilaf" };
  const options = { contentHashesByRecipeId: { pilaf: "a".repeat(64) } };
  const placed = preview(state, [action], options);
  assert.equal(placed.next.meals[date].planningIngredients[0].measure, "150 g");
  const protectedState = { ...state, cookingProfile: { version: 1, allergies: ["rice"], diet: "No restriction", dislikes: [], skillLevel: "Beginner", budget: "Medium", equipment: [] } };
  assert.throws(() => preview(protectedState, [action], options), /conflicts/);
  assert.throws(() => preview(state, [{ ...action, recipeId: "gone" }]), /current catalog/);
  const filled = preview(state, [{ kind: "fill" }]);
  assert.deepEqual(filled, preview(state, [{ kind: "fill" }]));
  assert.deepEqual(filled.next.meals[today], state.meals[today]);
  assert.ok(filled.next.meals[date]);
});

test("marking cooked defaults to no stock adjustment; explicit deduction and Undo show the actual batch effects", () => {
  const state = kitchen();
  assert.deepEqual(preview(state, [{ kind: "complete", date: today }]).next.pantry, state.pantry);
  const cooked = preview(state, [{ kind: "complete", date: today, deductStock: true }]);
  assert.deepEqual(cooked.next.pantry.map(p => p.measure), ["100 g"]);
  assert.match(cooked.changes.join(" "), /300 g → 100 g/);
  const undo = preview(cooked.next, [{ kind: "undo_cooked", date: today }]);
  assert.equal(undo.next.meals[today].status, "planned");
  assert.deepEqual(undo.next.pantry, state.pantry);
});

test("untrusted actions are restricted to supported fields and the selected week", () => {
  for (const invalid of [[], [{}], [{ kind: "fill", commandId: "arbitrary" }], [{ kind: "resize", date: today, portions: 0 }],
    [{ kind: "pantry_add", name: "beans", measure: "-10 g" }], [{ kind: "purchase", name: "eggs", measure: "" }],
    [{ kind: "move", from: friday, to: "2026-11-31" }], [{ kind: "complete", date: today, deductStock: "yes" }]]) {
    assert.throws(() => parsePlanChatActions(invalid));
  }
  assert.throws(() => preview(kitchen(), [{ kind: "move", from: friday, to: "2026-11-30" }]), /week shown/);
});
