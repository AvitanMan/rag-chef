import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "kitchen-commands" });
after(() => sources.dispose());
const { applyKitchenCommand } = await sources.import("app/lib/kitchen-commands.ts");
const { plannedDinnerFingerprint } = await sources.import("app/lib/cooking-session.ts");
const { createPlannedMeal, placePlannedDinner } = await sources.import("app/lib/kitchen-state.ts");
const { parseKitchenBackup, serializeKitchenBackup } = await sources.import("app/lib/kitchen-backup.ts");
const { combineKitchenEdits } = await sources.import("app/lib/kitchen-merge.ts");
const { shoppingForWeek } = await sources.import("app/lib/shopping-purchases.ts");
const { allocateMealStock, dinnerChickpeaReviews, resolvedMealIngredients } = await sources.import("app/lib/quantities.ts");
const { DEFAULT_COOKING_PROFILE } = await sources.import("app/lib/kitchen-types.ts");
const today = "2026-11-12", week = "2026-11-09", occurredAt = "2026-11-12T12:00:00.000Z";
const recipe = { id: "fixture:rice", title: "Rice and beans", image: null, category: "Dinner", cuisine: "Test", tags: [], servings: 2,
  ingredients: [{ name: "rice", measure: "200 g" }, { name: "beans", measure: "200 g" }], instructions: ["Cook until tender."],
  source: { name: "Synthetic", url: "https://example.test/rice" }, sourceUrl: "https://example.test/rice" };
function kitchen() {
  const meal = { ...createPlannedMeal(today, recipe), id: "original-dinner" };
  return { schemaVersion: 2, pantry: [{ id: "rice", name: "rice", measure: "1 kg" }, { id: "beans", name: "beans", measure: "1 kg" }], meals: { [today]: meal }, shoppingChecked: {}, migratedLegacy: true };
}
const command = (input, expectedRevision = 7) => ({ commandId: "intent-1", expectedRevision, ...input });
const apply = (state, input, context = {}) => applyKitchenCommand(state, command(input), { revision: 7, ...context });
function completion(state, overrides = {}) {
  return { type: "CompleteDinner", date: today, expectedMealId: state.meals[today].id, expectedFingerprint: plannedDinnerFingerprint(state.meals[today]), deductStock: true, occurredAt, today, ...overrides };
}

test("commands reject stale revisions and stale meal identities without changing any aggregate", () => {
  const state = kitchen(), before = structuredClone(state);
  const intent = { type: "ChangeDinnerAmounts", date: today, expectedMealId: "original-dinner", patch: { servings: 4 } };
  assert.strictEqual(applyKitchenCommand(state, command(intent, 6), { revision: 7 }), state);
  for (const expectedMealId of ["replaced-dinner", "", undefined]) assert.strictEqual(apply(state, { ...intent, expectedMealId }), state);
  assert.deepEqual(state, before);
  const changed = apply(state, intent);
  assert.equal(changed.meals[today].servings, 4);
  assert.deepEqual(changed.pantry, before.pantry);
  assert.deepEqual(state, before);
});

test("a citrus choice saves against this dinner's reviewed need, survives reload, and is invalidated by a changed amount", () => {
  const meal = createPlannedMeal(today, { ...recipe, ingredients: [{ name: "lemon juice", measure: "2 tbsp" }, { name: "bread", measure: "2 slices" }] });
  const state = { ...kitchen(), pantry: [{ id: "fruit", name: "lemons", measure: "2" }], meals: { [today]: meal } };
  const unresolved = shoppingForWeek(state, week, today).find(row => row.name === "lemon juice");
  const staleCheck = { ...state, shoppingChecked: { [unresolved.key]: true } };
  assert.strictEqual(apply(staleCheck, { type: "RecordPurchase", week, today, occurredAt, drafts: [
    { key: unresolved.key, name: unresolved.name, measure: "30 ml", pantryId: "purchase" },
  ] }), staleCheck);
  const [{ basis }] = allocateMealStock(meal, state.pantry, today).citrusReviews;
  const intent = { type: "SetDinnerCitrusChoice", today, date: today, expectedMealId: meal.id, fruit: "lemon", basis, count: 1 };
  for (const change of [{ basis: "old" }, { count: 3 }, { expectedMealId: "replaced" }]) {
    assert.strictEqual(apply(state, { ...intent, ...change }), state);
  }
  const confirmed = JSON.parse(JSON.stringify(apply(state, intent)));
  assert.deepEqual(confirmed.meals[today].citrusChoices, [{ fruit: "lemon", basis, count: 1 }]);
  assert.deepEqual(confirmed.pantry, state.pantry);
  assert.notEqual(plannedDinnerFingerprint(confirmed.meals[today]), plannedDinnerFingerprint(meal));
  assert.deepEqual(shoppingForWeek(confirmed, week, today).map(row => row.name), ["bread"]);
  assert.equal(apply(confirmed, { ...intent, count: "remove" }).meals[today].citrusChoices, undefined);
  assert.equal(apply(confirmed, { ...intent, count: null }).meals[today].citrusChoices[0].count, null);
  const change = patch => apply(confirmed, { type: "ChangeDinnerAmounts", date: today, expectedMealId: meal.id, patch });
  assert.deepEqual(change({ ingredientOverrides: { 1: "3 slices" } }).meals[today].citrusChoices, confirmed.meals[today].citrusChoices);
  assert.equal(change({ servings: 4 }).meals[today].citrusChoices, undefined);
  const repeated = { ...confirmed.meals[today], id: "repeat", date: "2026-11-13" };
  assert.equal(apply(confirmed, { type: "PlaceDinner", meal: repeated, expectedMealId: null }).meals[repeated.date].citrusChoices, undefined);
});

const chickpeaLine = "150 g of dry or 500 g of cooked chickpeas";
const stew = { ...recipe, id: "fixture:stew", title: "Chickpea Stew", servings: 6, ingredients: [{ name: chickpeaLine, measure: "" }] };
function chooseChickpeas(meal, form, useSavedAmount = false) {
  return { type: "SetDinnerChickpeaChoice", expectedMealId: meal.id, date: meal.date, ingredientIndex: 0, form,
    expectedBasis: dinnerChickpeaReviews(meal)[0].basis, useSavedAmount };
}

test("the cooked-or-canned source limits a saved choice and its approved can count", () => {
  const name = "cooked chickpeas (garbanzo beans), drained or 1 can (15 ounces) chickpeas, rinsed and drained";
  const ingredient = { name, measure: "2 cups" };
  const meal = { ...createPlannedMeal(today, { ...recipe, ingredients: [ingredient] }), ingredientOverrides: { 0: "240 ml" } };
  const state = { ...kitchen(), meals: { [today]: meal } };
  assert.strictEqual(apply(state, chooseChickpeas(meal, "dry")), state);
  assert.strictEqual(apply(state, chooseChickpeas(meal, "canned", true)), state);
  const cooked = apply(state, chooseChickpeas(meal, "cooked", true));
  assert.equal(resolvedMealIngredients(cooked.meals[today])[0].measure, "240 ml");
  const canned = apply(cooked, chooseChickpeas(cooked.meals[today], "canned"));
  assert.deepEqual(canned.meals[today].chickpeaChoices, [{ ingredientIndex: 0, sourceName: name, form: "canned" }]);
  assert.deepEqual(canned.meals[today].ingredientOverrides, { 0: "240 ml" });
  assert.equal(resolvedMealIngredients(canned.meals[today])[0].measure, "1 can");
  const [review] = dinnerChickpeaReviews(canned.meals[today]);
  const editCans = amount => apply(canned, { type: "ChangeDinnerAmounts", expectedMealId: meal.id, date: today,
    patch: { ingredientOverrides: { 0: amount }, expectedChickpeaBasis: review.basis } });
  assert.strictEqual(editCans("15 oz"), canned);
  const customized = editCans("2 cans");
  assert.equal(resolvedMealIngredients(customized.meals[today])[0].measure, "2 cans");
  assert.deepEqual(parseKitchenBackup(serializeKitchenBackup(customized)).state.meals[today], customized.meals[today]);
  for (const broken of [
    { ...customized.meals[today], ingredientOverrides: { 0: "30 oz" } },
    { ...customized.meals[today], ingredientOverrides: {}, personalAmountIndices: [0],
      planningIngredients: [{ name, measure: "2 cups" }] },
    { ...meal, chickpeaChoices: [{ ingredientIndex: 0, sourceName: name, form: "dry" }] },
  ]) assert.throws(() => serializeKitchenBackup({ ...state, meals: { [today]: broken } }));
  const personalCan = { ...meal, ingredientOverrides: {}, personalAmountIndices: [0],
    planningIngredients: [{ name, measure: "1 can" }], servings: 4 };
  const withPersonal = { ...state, meals: { [today]: personalCan } };
  assert.strictEqual(apply(withPersonal, chooseChickpeas(personalCan, "cooked", true)), withPersonal);
  const cookedWithSource = apply(withPersonal, chooseChickpeas(personalCan, "cooked"));
  assert.equal(cookedWithSource.meals[today].chickpeaChoices[0].useSavedAmount, undefined);
  assert.equal(cookedWithSource.meals[today].planningIngredients[0].measure, "1 can");
  const [cookedReview] = dinnerChickpeaReviews(cookedWithSource.meals[today]);
  assert.strictEqual(apply(cookedWithSource, { type: "ChangeDinnerAmounts", expectedMealId: meal.id, date: today,
    patch: { ingredientOverrides: { 0: "3 cans" }, expectedChickpeaBasis: cookedReview.basis } }), cookedWithSource);
  const approved = apply(cookedWithSource, chooseChickpeas(cookedWithSource.meals[today], "canned", true));
  assert.equal(resolvedMealIngredients(approved.meals[today])[0].measure, "2 cans");
  const dryRecipe = createPlannedMeal(today, stew);
  const dryState = { ...kitchen(), meals: { [today]: dryRecipe } };
  assert.strictEqual(apply(dryState, chooseChickpeas(dryRecipe, "canned")), dryState);
});

test("choosing chickpeas applies only a reviewed form and an explicitly assigned saved amount", () => {
  const meal = { ...createPlannedMeal(today, stew), ingredientOverrides: { 0: "200 g" } };
  const state = { ...kitchen(), meals: { [today]: meal } };
  const first = chooseChickpeas(meal, "dry");
  const dry = apply(state, first);
  assert.deepEqual(dry.meals[today].chickpeaChoices, [{ ingredientIndex: 0, sourceName: chickpeaLine, form: "dry" }]);
  const amount = state => resolvedMealIngredients(state.meals[today])[0].measure;
  assert.equal(amount(dry), "150 g");
  assert.strictEqual(apply(dry, { ...first, form: "cooked" }), dry);
  const assigned = apply(dry, chooseChickpeas(dry.meals[today], "dry", true));
  assert.equal(amount(assigned), "200 g");
  assert.deepEqual(assigned.meals[today].recipe.ingredients, stew.ingredients);
  const editAmount = (state, patch) => apply(state, { type: "ChangeDinnerAmounts", date: today, expectedMealId: meal.id, patch });
  const half = editAmount(assigned, { servings: 3 });
  assert.equal(amount(half), "200 g", "a scoped dinner override is absolute");
  const oldDryEdit = { ingredientOverrides: { 0: "225 g" }, expectedChickpeaBasis: dinnerChickpeaReviews(half.meals[today])[0].basis };
  const cooked = apply(half, chooseChickpeas(half.meals[today], "cooked"));
  assert.strictEqual(editAmount(cooked, oldDryEdit), cooked, "an amount entered for dry cannot attach to cooked after a concurrent change");
  assert.equal(amount(cooked), "250 g");
  assert.equal(cooked.meals[today].ingredientOverrides[0], "200 g");
  assert.strictEqual(editAmount(cooked, { ingredientOverrides: { 0: "225 g" } }), cooked);
  const guarded = { expectedChickpeaBasis: dinnerChickpeaReviews(cooked.meals[today])[0].basis };
  const updated = editAmount(cooked, { ...guarded, ingredientOverrides: { 0: "225 g" } });
  assert.equal(amount(updated), "225 g");
  const cleared = editAmount(updated, { expectedChickpeaBasis: dinnerChickpeaReviews(updated.meals[today])[0].basis, ingredientOverrides: {} });
  assert.equal(amount(cleared), "250 g");
  assert.equal(cleared.meals[today].chickpeaChoices[0].useSavedAmount, undefined);
  for (const patch of [{ id: "replaced" }, { locked: true }, { status: "cooked" }, { servings: 3 }, { ingredientOverrides: { 0: "110 g" } },
    { recipe: { ...stew, instructions: ["Revised recipe directions."] } }]) {
    const changed = { ...state, meals: { [today]: { ...meal, ...patch } } };
    assert.strictEqual(apply(changed, first), changed);
  }
  const newStock = { ...state, pantry: [] };
  assert.equal(apply(newStock, first).meals[today].chickpeaChoices[0].form, "dry");
});

test("personal chickpea amounts scale after confirmation and repeated dinners start with their own choice", () => {
  const contentHash = "a".repeat(64);
  const amounts = { referenceServings: 6, contentHash, amounts: [{ ingredientIndex: 0, originalName: chickpeaLine, measure: "180 g" }] };
  const original = createPlannedMeal(today, stew, true, { amounts, contentHash });
  const meal = { ...original, servings: 3 };
  const state = { ...kitchen(), meals: { [today]: meal } };
  const unassigned = apply(state, chooseChickpeas(meal, "dry"));
  assert.equal(resolvedMealIngredients(unassigned.meals[today])[0].measure, "75 g");
  const confirmed = apply(unassigned, chooseChickpeas(unassigned.meals[today], "dry", true));
  assert.equal(resolvedMealIngredients(confirmed.meals[today])[0].measure, "90 g");
  assert.deepEqual(confirmed.meals[today].planningIngredients, original.planningIngredients);
  const restored = parseKitchenBackup(serializeKitchenBackup(confirmed)).state;
  assert.deepEqual(restored.meals[today], confirmed.meals[today]);
  for (const edit of [{ form: "canned" }, { ingredientIndex: 1 }, { sourceName: "chickpeas" }, { useSavedAmount: 1 }]) {
    const corrupted = structuredClone(confirmed);
    Object.assign(corrupted.meals[today].chickpeaChoices[0], edit);
    assert.throws(() => serializeKitchenBackup(corrupted));
  }
  const repeatDate = "2026-11-13";
  const copied = placePlannedDinner(restored, repeatDate, stew, null, restored.meals[today]);
  const repeated = copied.meals[repeatDate];
  assert.equal(repeated.chickpeaChoices, undefined);
  assert.equal(dinnerChickpeaReviews(repeated)[0].savedAmount, "90 g");
  const placed = apply(confirmed, { type: "PlaceDinner", expectedMealId: null, meal: { ...confirmed.meals[today], date: repeatDate, id: "repeat" } });
  assert.equal(placed.meals[repeatDate].chickpeaChoices, undefined);
  const base = { ...copied, meals: { [today]: meal, [repeatDate]: repeated } };
  const mine = apply(base, chooseChickpeas(meal, "dry")), theirs = apply(base, chooseChickpeas(repeated, "cooked"));
  const merged = combineKitchenEdits(base, mine, theirs, true);
  assert.deepEqual([merged.state.meals[today], merged.state.meals[repeatDate]], [mine.meals[today], theirs.meals[repeatDate]]);
  assert.ok(combineKitchenEdits(base, mine, apply(base, chooseChickpeas(meal, "cooked")), true).reason);
});

test("locked and cooked dinners cannot be replaced, removed, or have amounts changed", () => {
  for (const protection of [{ locked: true }, { status: "cooked", completion: { id: "finished", at: occurredAt, deductions: [] } }]) {
    const state = kitchen(); state.meals[today] = { ...state.meals[today], ...protection };
    const replacement = { ...state.meals[today], id: "replacement" };
    for (const intent of [
      { type: "ChangeDinnerAmounts", date: today, expectedMealId: "original-dinner", patch: { servings: 4 } },
      { type: "PlaceDinner", meal: replacement, expectedMealId: "original-dinner" },
      { type: "RemoveDinners", dinners: [{ date: today, expectedMealId: "original-dinner" }] },
    ]) assert.strictEqual(apply(state, intent), state);
  }
});

test("placing dinner requires the reviewed destination and preserves a detached recipe snapshot", () => {
  const state = kitchen(), replacement = { ...createPlannedMeal(today, recipe), id: "replacement" };
  assert.strictEqual(apply(state, { type: "PlaceDinner", meal: replacement, expectedMealId: null }), state);
  const placed = apply(state, { type: "PlaceDinner", meal: replacement, expectedMealId: "original-dinner" });
  assert.equal(placed.meals[today].id, "replacement");
  replacement.recipe.ingredients[0].measure = "999 kg";
  assert.equal(placed.meals[today].recipe.ingredients[0].measure, "200 g");
  assert.equal(state.meals[today].id, "original-dinner");
});

test("ordinary placement cannot update the cooking details of a saved recipe", () => {
  const state = kitchen(), before = structuredClone(state);
  const place = (next, target = state) => apply(target, {
    type: "PlaceDinner", expectedMealId: "original-dinner", meal: createPlannedMeal(today, next),
  });
  const revised = { ...recipe, ingredients: [{ name: "rice", measure: "250 g" }, recipe.ingredients[1]] };
  assert.strictEqual(place(revised), state);
  assert.strictEqual(place({ ...recipe, instructions: ["Oven:", "Bake until tender."] }), state);
  assert.deepEqual(state, before);

  const photo = { ...recipe, image: "https://example.test/rice.jpg" };
  assert.deepEqual(place(photo).meals[today].recipe, photo);
  const other = { ...revised, id: "fixture:pilaf" };
  assert.deepEqual(place(other).meals[today].recipe, other);
  const missing = { ...state, meals: { [today]: { ...state.meals[today], recipe: null } } };
  assert.deepEqual(place(revised, missing).meals[today].recipe, revised);
});

test("invalid amount payloads cannot partially update a dinner or its stock", () => {
  const state = kitchen(), before = structuredClone(state);
  for (const patch of [{ servings: -1 }, { servings: 4, batches: 0 }, { servings: 4, status: "cooked" }, { ingredientOverrides: { 0: "-2 g" } }]) {
    assert.strictEqual(apply(state, { type: "ChangeDinnerAmounts", date: today, expectedMealId: "original-dinner", patch }), state);
    assert.deepEqual(state, before);
  }
});

test("completion is fingerprint-bound, updates dinner and stock together, and cannot deduct twice", () => {
  const state = kitchen(), before = structuredClone(state), intent = completion(state);
  const changedAmounts = { ...state, meals: { [today]: { ...state.meals[today], servings: 4 } } };
  assert.strictEqual(apply(changedAmounts, intent), changedAmounts);
  assert.strictEqual(apply(state, { ...intent, occurredAt: "invalid-time" }), state);
  assert.deepEqual(state, before);
  const completed = apply(state, intent);
  assert.equal(completed.meals[today].status, "cooked");
  assert.deepEqual(completed.pantry.map(row => row.measure), ["800 g", "800 g"]);
  assert.equal(completed.meals[today].completion.deductions.length, 2);
  assert.strictEqual(apply(completed, intent), completed);
  assert.deepEqual(state, before);
});

test("undo requires the exact completion and cannot partially restore a full pantry", () => {
  const completed = apply(kitchen(), completion(kitchen()));
  const intent = { type: "UndoDinner", date: today, expectedMealId: "original-dinner", expectedCompletionId: completed.meals[today].completion.id };
  assert.strictEqual(apply(completed, { ...intent, expectedCompletionId: "old-completion" }), completed);
  const full = { ...completed, pantry: Array.from({ length: 499 }, (_, index) => ({ id: `unrelated-${index}`, name: `Unrelated ${index}`, measure: "1 g" })) };
  const before = structuredClone(full);
  assert.strictEqual(apply(full, intent), full);
  assert.deepEqual(full, before);
  const restored = apply(completed, intent);
  assert.deepEqual(restored.pantry.map(row => row.measure), ["1000 g", "1000 g"]);
  assert.equal(restored.meals[today].status, "planned");
  assert.strictEqual(apply(restored, intent), restored);
});

test("an old Undo command cannot undo a newer cooking of the same dinner before autosave", () => {
  const initial = kitchen();
  const first = applyKitchenCommand(initial, { ...command(completion(initial)), commandId: "first-cooking" }, { revision: 7 });
  const undo = command({ type: "UndoDinner", date: today, expectedMealId: "original-dinner", expectedCompletionId: first.meals[today].completion.id });
  const restored = applyKitchenCommand(first, undo, { revision: 7 });
  const second = applyKitchenCommand(restored, { ...command(completion(restored)), commandId: "second-cooking" }, { revision: 7 });
  assert.equal(first.meals[today].completion.id, "first-cooking");
  assert.equal(second.meals[today].completion.id, "second-cooking");
  assert.strictEqual(applyKitchenCommand(second, undo, { revision: 7 }), second);
  assert.equal(second.meals[today].status, "cooked");
  assert.deepEqual(second.pantry.map(row => row.measure), ["800 g", "800 g"]);
});

test("reviewed purchases add all batches once and reject a partially invalid draft", () => {
  const state = { ...kitchen(), pantry: [] };
  const items = shoppingForWeek(state, week, today);
  state.shoppingChecked = Object.fromEntries(items.map(item => [item.key, true]));
  const drafts = items.map((item, index) => ({ key: item.key, name: item.name, measure: item.measure, pantryId: `bought-${index}` }));
  const intent = { type: "RecordPurchase", week, today, drafts, occurredAt };
  const before = structuredClone(state);
  assert.strictEqual(apply(state, { ...intent, drafts: [drafts[0], { ...drafts[1], measure: "-1 g" }] }), state);
  assert.deepEqual(state, before);
  const purchased = apply(state, intent);
  assert.equal(purchased.pantry.length, 2);
  assert.equal(purchased.shoppingPurchases.length, 1);
  assert.equal(purchased.shoppingPurchases[0].id, "intent-1");
  assert.strictEqual(apply(purchased, intent), purchased);
  assert.deepEqual(state, before);
});

test("shopping check Undo only unchecks the reviewed cycle before a purchase is recorded", () => {
  const state = { ...kitchen(), pantry: [] };
  const [item] = shoppingForWeek(state, week, today);
  const key = item.key;
  const check = { type: "SetShoppingBought", key, bought: true, commandId: "first-check" };
  const undo = { type: "UndoShoppingCheck", key, cycleId: check.commandId };
  const checked = apply(state, check);
  assert.strictEqual(apply(checked, { ...undo, key: [key] }), checked);
  const undone = apply(checked, undo);
  assert.deepEqual(undone, apply(checked, { type: "SetShoppingBought", key, bought: false }));
  assert.strictEqual(apply(undone, undo), undone);
  const rechecked = apply(undone, { ...check, commandId: "second-check" });
  assert.strictEqual(apply(rechecked, undo), rechecked);
  const purchased = apply(checked, { type: "RecordPurchase", week, today, occurredAt,
    drafts: [{ key, cycleId: check.commandId, name: item.name, measure: item.measure, pantryId: "bought-batch" }] });
  assert.equal(purchased.pantry.length, 1);
  assert.strictEqual(apply(purchased, undo), purchased);
});

test("stocktake commands preserve concurrent batch changes and reject invalid replacements atomically", () => {
  const state = kitchen(), snapshot = structuredClone(state.pantry[0]);
  const intent = { type: "ReplacePantryBatch", snapshot, replacement: { ...snapshot, measure: "500 g" } };
  const changed = { ...state, pantry: [{ ...snapshot, measure: "900 g" }, state.pantry[1]] };
  assert.strictEqual(apply(changed, intent), changed);
  assert.strictEqual(apply(state, { ...intent, replacement: { ...snapshot, measure: "-1 g" } }), state);
  const corrected = apply(state, intent);
  assert.equal(corrected.pantry[0].measure, "500 g");
  assert.deepEqual(corrected.pantry[1], state.pantry[1]);
  assert.deepEqual(corrected.meals, state.meals);
});

test("member commands cannot replace the household cooking profile", () => {
  const state = { ...kitchen(), cookingProfile: { ...DEFAULT_COOKING_PROFILE, allergies: ["peanut"] } };
  assert.strictEqual(apply(state, { type: "SetCookingProfile", profile: DEFAULT_COOKING_PROFILE }, { canEditProfile: false }), state);
  assert.deepEqual(apply(state, { type: "SetCookingProfile", profile: DEFAULT_COOKING_PROFILE }, { canEditProfile: true }).cookingProfile.allergies, []);
});
