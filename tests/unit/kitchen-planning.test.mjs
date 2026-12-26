import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "kitchen-planning" });
after(sources.dispose);
const { allocateMealStock, allocateStockForMeals, buildShoppingList, consumptionPreview, completeMeal, undoMeal, undoMealProblem, resolvedMealIngredients, mealReadiness } = await sources.import("app/lib/quantities.ts");
const { recipePantryDetails } = await sources.import("app/lib/recipe-browser.ts");
const { DEFAULT_COOKING_PROFILE } = await sources.import("app/lib/kitchen-types.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const { fillEmptyDays, planningRandom } = await sources.import("app/lib/kitchen-planning.ts");
const { availablePantryNames } = await sources.import("app/lib/kitchen-stock.ts");
const { validateKitchenState } = await sources.import("app/lib/kitchen-validation.ts");
const { parseKitchenBackup, serializeKitchenBackup } = await sources.import("app/lib/kitchen-backup.ts");

const recipe = (id, ingredients = [{ name: "rice", measure: "400 g" }]) => ({ id, title: `Dinner ${id}`, servings: 2, ingredients, instructions: ["Follow the original source instructions."], tags: [], image: null, category: "Dinner", cuisine: "Home cooking", source: { name: "Test", url: "https://example.com/recipe" }, sourceUrl: "https://example.com/recipe" });
const meal = (date = "2026-10-22", value = recipe("rice")) => createPlannedMeal(date, value);
const stock = (id, name, measure, useBy) => ({ id, name, measure, ...(useBy ? { useBy } : {}) });
const kitchen = (pantry = [], meals = {}) => ({ schemaVersion: 2, pantry, meals, shoppingChecked: {}, migratedLegacy: true });
// Without an explicit household day, completeMeal uses the local date of the timestamp.
const localNoon = date => new Date(`${date}T12:00:00`).toISOString();

test("completion uses the supplied household day for stock eligibility around UTC midnight", () => {
  const dinner = meal("2026-11-01");
  const initial = kitchen([stock("rice", "rice", "1 kg", "2026-11-01")], { [dinner.date]: dinner });
  const at = "2026-11-01T23:30:00Z";
  const previousDay = completeMeal(initial, dinner.date, true, at, "2026-11-01");
  const nextDay = completeMeal(initial, dinner.date, true, at, "2026-11-02");
  assert.equal(previousDay.pantry[0].measure, "600 g");
  assert.equal(previousDay.meals[dinner.date].completion.deductions.length, 1);
  assert.equal(nextDay.pantry[0].measure, "1 kg");
  assert.equal(nextDay.meals[dinner.date].completion.deductions.length, 0);
  assert.equal(nextDay.meals[dinner.date].status, "cooked");
  assert.equal(initial.pantry[0].measure, "1 kg");
});

test("source descriptions use the same pantry coverage, shopping and completion identity", () => {
  const source = recipe("pasta-bake", [{ name: "any small pasta", measure: "400 g" }, { name: "medium zucchini, grated", measure: "3" }, { name: "cheese, grated", measure: "250 g" }]);
  const original = structuredClone(source);
  const dinner = meal("2026-10-26", source);
  const pantry = [stock("pasta", "macaroni", "500 g"), stock("zucchini", "zucchini", "3"), stock("cheese", "cheese", "500 g"), stock("cooked", "cooked pasta", "200 g")];
  assert.equal(recipePantryDetails(source, pantry.map(row => row.name)).coverage, 1);
  assert.equal(mealReadiness(dinner, pantry, dinner.date).coveredCount, 3);
  assert.deepEqual(buildShoppingList([dinner], pantry, dinner.date), []);
  const before = kitchen(pantry, { [dinner.date]: dinner });
  const cooked = completeMeal(before, dinner.date, true, "2026-10-26T12:00:00Z");
  assert.deepEqual(cooked.pantry.map(row => row.measure), ["100 g", "0", "250 g", "200 g"]);
  assert.deepEqual(undoMeal(cooked, dinner.date).pantry, pantry);
  assert.deepEqual(source, original, "attributed source wording stays unchanged");
});

test("a broad pasta label prompts a shape check while named stock covers only the compatible amount", () => {
  const dinner = meal("2026-10-26", recipe("bake", [{ name: "any small pasta", measure: "400 g" }]));
  const pantry = [stock("small", "penne", "100 g"), stock("unspecified", "pasta", "350 g"), stock("long", "spaghetti", "500 g")];
  const [item] = buildShoppingList([dinner], pantry, dinner.date);
  assert.equal(item.measure, "300 g");
  assert.equal(item.pantryMeasure, "100 g");
  assert.equal(item.checkPastaShape, true);
  assert.match(item.preparationNote, /check the shape of your pasta/i);
  assert.deepEqual(item.sources[0].reviewWarnings, [item.preparationNote]);
  assert.equal(mealReadiness(dinner, pantry, dinner.date).reviewCount, 1);
  const allocation = allocateMealStock(dinner, pantry, dinner.date);
  assert.deepEqual(allocation.deductions.map(row => row.pantryId), ["small"]);
  const confirmed = pantry.map(row => row.id === "unspecified" ? { ...row, name: "macaroni" } : row);
  assert.deepEqual(buildShoppingList([dinner], confirmed, dinner.date), []);
  for (const unavailable of [stock("old", "pasta", "350 g", "2026-10-25"), stock("empty", "pasta", "0 g"), pantry[2]]) {
    const [missing] = buildShoppingList([dinner], [unavailable], dinner.date);
    assert.equal(missing.checkPastaShape, undefined);
    assert.equal(missing.measure, "400 g");
  }
  const [wrongState] = buildShoppingList([dinner], [stock("leftovers", "cooked macaroni", "500 g")], dinner.date);
  assert.match(wrongState.preparationNote, /cooked and uncooked/i);
  assert.equal(wrongState.checkPastaShape, undefined);
});

test("specific pasta requirements get their shape before a flexible requirement uses the remaining batch", () => {
  const dinner = meal("2026-10-26", recipe("two-pastas", [
    { name: "any small pasta", measure: "200 g" }, { name: "penne", measure: "150 g" },
  ]));
  const pantry = [stock("a", "penne", "150 g"), stock("b", "elbow macaroni", "200 g")];
  assert.deepEqual(buildShoppingList([dinner], pantry, dinner.date), []);
  assert.deepEqual(allocateMealStock(dinner, pantry, dinner.date).pantry.map(row => row.measure), ["0 g", "0 g"]);
  const [short] = buildShoppingList([dinner], pantry.slice(0, 1), dinner.date);
  assert.deepEqual([short.name, short.measure], ["any small pasta", "200 g"]);
});

test("weekly shape checks respect dates and generic pasta already reserved by a different dinner", () => {
  const bake = recipe("small-pasta", [{ name: "any small pasta", measure: "200 g" }]);
  const first = meal("2026-10-26", bake), second = meal("2026-10-27", bake);
  const pantry = [stock("unidentified", "pasta", "200 g", first.date)];
  const rows = buildShoppingList([first, second], pantry, first.date);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find(item => item.checkPastaShape).mealDates, [first.date]);
  assert.deepEqual(rows.find(item => !item.checkPastaShape).mealDates, [second.date]);
  assert.notEqual(rows[0].key, rows[1].key);
  const generic = meal(second.date, recipe("generic", [{ name: "pasta", measure: "200 g" }]));
  const [stillMissing] = buildShoppingList([first, generic], [stock("reserved", "pasta", "200 g")], first.date);
  assert.equal(stillMissing.measure, "200 g");
  assert.equal(stillMissing.checkPastaShape, undefined);
});

test("optional pantry and deduction dates round-trip while old kitchens remain unchanged", () => {
  const original = kitchen([stock("old", "rice", "1 kg")]);
  const before = structuredClone(original);
  validateKitchenState(original);
  assert.deepEqual(original, before);
  const dated = kitchen([stock("dated", "rice", "1 kg", "2028-02-29")]);
  assert.deepEqual(parseKitchenBackup(serializeKitchenBackup(dated)).state, { ...dated, cookingProfile: DEFAULT_COOKING_PROFILE });
  for (const useBy of ["2026-02-29", "2026-13-01", "", null, "tomorrow"]) {
    const invalid = kitchen([{ ...stock("invalid", "rice", "1 kg"), useBy }]);
    assert.throws(() => validateKitchenState(invalid), /useBy/);
  }
});

test("undo checks every restored batch before changing a nearly full pantry or the cooked dinner", () => {
  const dinner = meal("2026-10-22", recipe("rice-and-beans", [
    { name: "rice", measure: "400 g" }, { name: "beans", measure: "200 g" }, { name: "oil", measure: "30 ml" },
  ]));
  const cooked = completeMeal(kitchen([
    stock("rice", "rice", "500 g"), stock("beans", "beans", "500 g"), stock("oil", "oil", "100 ml"),
  ], { [dinner.date]: dinner }), dinner.date, true, "2026-10-22T12:00:00.000Z");
  // Rice can merge into its existing row, but beans and oil were removed.
  const full = { ...cooked, pantry: [cooked.pantry[0], ...Array.from({ length: 499 }, (_, index) => stock(`other-${index}`, `Other food ${index}`, "1"))] };
  validateKitchenState(full);
  const before = structuredClone(full);
  assert.match(undoMealProblem(full, dinner.date), /Remove 2 pantry rows/);
  assert.strictEqual(undoMeal(full, dinner.date), full);
  assert.deepEqual(full, before, "a blocked undo cannot partially restore rice or remove completion history");

  const oneSpace = { ...full, pantry: full.pantry.slice(0, 499) };
  assert.match(undoMealProblem(oneSpace, dinner.date), /Remove 1 pantry row/);
  assert.strictEqual(undoMeal(oneSpace, dinner.date), oneSpace);
  const room = { ...full, pantry: full.pantry.slice(0, 498) };
  assert.equal(undoMealProblem(room, dinner.date), "");
  const restored = undoMeal(room, dinner.date);
  assert.equal(restored.pantry.length, 500);
  assert.equal(restored.pantry.find(row => row.id === "rice").measure, "500 g");
  assert.equal(restored.pantry.find(row => row.id === "beans").measure, "200 g");
  assert.equal(restored.pantry.find(row => row.id === "oil").measure, "30 ml");
  assert.equal(restored.meals[dinner.date].status, "planned");
  assert.equal(restored.meals[dinner.date].completion, undefined);
  validateKitchenState(restored);
  assert.deepEqual(parseKitchenBackup(serializeKitchenBackup(restored)).state, { ...restored, cookingProfile: DEFAULT_COOKING_PROFILE });
  assert.strictEqual(undoMeal(restored, dinner.date), restored);
});

test("a full pantry still permits undo when all consumed stock restores into existing rows", () => {
  const dinner = meal();
  const pantry = [stock("rice", "rice", "500 g"), ...Array.from({ length: 499 }, (_, index) => stock(`other-${index}`, `Other food ${index}`, "1"))];
  const cooked = completeMeal(kitchen(pantry, { [dinner.date]: dinner }), dinner.date, true, "2026-10-22T12:00:00.000Z");
  assert.equal(undoMealProblem(cooked, dinner.date), "");
  const restored = undoMeal(cooked, dinner.date);
  assert.deepEqual(restored.pantry, pantry);
  assert.equal(restored.meals[dinner.date].status, "planned");
  validateKitchenState(restored);
});

test("availability dates are inclusive and never count known zero or past stock", () => {
  const pantry = [stock("today", "rice", "2 kg", "2026-10-22"), stock("past", "beans", "2 kg", "2026-10-21"), stock("zero", "pasta", "0 g"), stock("unknown", "garlic", "some")];
  assert.deepEqual(availablePantryNames(pantry, "2026-10-22"), ["rice", "garlic"]);
  assert.deepEqual(availablePantryNames(pantry, "2026-10-23"), ["garlic"]);
});

test("one virtual inventory respects meal dates and shopping agrees with consumption", () => {
  const first = meal(), second = meal("2026-10-23");
  const pantry = [stock("early", "rice", "500 g", "2026-10-22"), stock("undated", "rice", "200 g")];
  const before = structuredClone({ first, second, pantry });
  const allocation = allocateStockForMeals([second, first], pantry, "2026-10-22");
  assert.equal(allocation.allocations[0].deductions[0].pantryId, "early");
  assert.equal(allocation.pantry.find((item) => item.id === "early").measure, "100 g");
  assert.equal(allocation.pantry.find((item) => item.id === "undated").measure, "0 g");
  assert.equal(allocation.allocations[1].coverage, 0.5);
  assert.ok(allocation.allocations[1].notes.some((note) => note.includes("past its entered use-by date")));
  const [shopping] = buildShoppingList([first, second], pantry, "2026-10-22");
  assert.equal(shopping.requiredMeasure, "800 g");
  assert.equal(shopping.pantryMeasure, "600 g");
  assert.equal(shopping.measure, "200 g");
  assert.ok(shopping.notes.some((note) => note.includes("excluded")));
  assert.deepEqual(completeMeal(kitchen(pantry, { [first.date]: first }), first.date, true, localNoon(first.date)).pantry, allocation.allocations[0].pantry);
  assert.deepEqual({ first, second, pantry }, before);
});

test("unknown and incompatible amounts cannot create quantified coverage or deductions", () => {
  const value = meal();
  const result = allocateMealStock(value, [stock("unknown", "rice", "some"), stock("cups", "rice", "2 cups"), stock("zero", "rice", "0 g")]);
  assert.equal(result.coverage, 0);
  assert.equal(result.useSoonCoverage, 0);
  assert.deepEqual(result.deductions, []);
  assert.equal(buildShoppingList([value], result.pantry)[0].needsReview, true);
});

test("historical unfinished dinners cannot make past-dated stock available again", () => {
  const dinner = meal("2030-01-10");
  const pantry = [stock("past", "rice", "400 g", "2030-01-10")];
  const today = "2030-01-12";
  assert.equal(allocateMealStock(dinner, pantry, today).coverage, 0);
  assert.deepEqual(allocateStockForMeals([dinner], pantry, today).allocations[0].deductions, []);
  const [shopping] = buildShoppingList([dinner], pantry, today);
  assert.equal(shopping.measure, "400 g");
  assert.equal(shopping.pantryMeasure, "0 g");
  assert.ok(shopping.notes.some((note) => note.includes("excluded")));
  assert.deepEqual(consumptionPreview(dinner, pantry, today).deductions, []);
  const state = kitchen(pantry, { [dinner.date]: dinner });
  const cooked = completeMeal(state, dinner.date, true, "2030-01-12T12:00:00.000Z");
  assert.deepEqual(cooked.pantry, pantry);
  assert.deepEqual(cooked.meals[dinner.date].completion.deductions, []);
});

test("cooking a future dinner early checks stock against the actual cooking date", () => {
  const dinner = meal("2030-01-14");
  const pantry = [stock("today", "rice", "400 g", "2030-01-12")];
  assert.equal(buildShoppingList([dinner], pantry, "2030-01-12")[0].measure, "400 g", "forecast respects the planned date");
  assert.equal(consumptionPreview(dinner, pantry, "2030-01-12").deductions[0].after, "0 g");
  const cooked = completeMeal(kitchen(pantry, { [dinner.date]: dinner }), dinner.date, true, localNoon("2030-01-12"));
  assert.equal(cooked.pantry[0].measure, "0 g");
  assert.equal(cooked.meals[dinner.date].completion.deductions[0].useBy, "2030-01-12");
});

test("undo retains edited dates and recreates deleted stock with its captured date", () => {
  const dinner = meal();
  const initial = kitchen([stock("rice", "rice", "1 kg", "2026-10-22")], { [dinner.date]: dinner });
  const cooked = completeMeal(initial, dinner.date, true, localNoon(dinner.date));
  assert.equal(cooked.meals[dinner.date].completion.deductions[0].useBy, "2026-10-22");
  validateKitchenState(cooked);
  const deleted = undoMeal({ ...cooked, pantry: [] }, dinner.date);
  assert.deepEqual(deleted.pantry, [stock("rice", "rice", "400 g", "2026-10-22")]);
  const edited = undoMeal({ ...cooked, pantry: [{ ...cooked.pantry[0], useBy: "2026-10-28" }] }, dinner.date);
  assert.equal(edited.pantry[0].measure, "1000 g");
  assert.equal(edited.pantry[0].useBy, "2026-10-28");
  const invalid = structuredClone(cooked);
  invalid.meals[dinner.date].completion.deductions[0].useBy = "2026-02-29";
  assert.throws(() => validateKitchenState(invalid), /useBy/);
});

test("final cooking amounts apply overrides once and preserve legacy source semantics", () => {
  const source = recipe("normal", [{ name: "rice", measure: "400 g" }, { name: "salt", measure: "to taste" }]);
  const value = meal("2026-10-22", source);
  value.servings = 4;
  assert.deepEqual(resolvedMealIngredients(value), [{ name: "rice", measure: "800 g", needsReview: false }, { name: "salt", measure: "to taste", needsReview: true }]);
  value.ingredientOverrides["0"] = "350 g";
  assert.equal(resolvedMealIngredients(value)[0].measure, "350 g");
  const raw = recipe("embedded", [{ name: "200 g flour", measure: "" }]);
  const legacy = createPlannedMeal("2026-10-22", raw, false);
  assert.equal(resolvedMealIngredients(legacy)[0].needsReview, true);
  const normalized = createPlannedMeal("2026-10-22", raw);
  assert.equal(resolvedMealIngredients(normalized)[0].measure, "200 g");
  assert.deepEqual(raw.ingredients, [{ name: "200 g flour", measure: "" }]);
});

test("saved dinners reserve stock before filling future empty days", () => {
  const saved = meal("2026-10-25", recipe("saved-rice", [{ name: "rice", measure: "300 g" }]));
  saved.locked = true;
  const meals = { [saved.date]: saved };
  const before = structuredClone(meals);
  const result = fillEmptyDays([recipe("other-rice", [{ name: "rice", measure: "300 g" }]), recipe("pasta", [{ name: "pasta", measure: "300 g" }])], [stock("rice", "rice", "300 g"), stock("pasta", "pasta", "300 g")], "2026-10-19", meals, "2026-10-22");
  assert.equal(result.additions[0].recipeId, "pasta");
  assert.ok(result.additions.every((item) => item.date >= "2026-10-22"));
  assert.strictEqual(result.meals[saved.date], saved);
  assert.deepEqual(meals, before);
});

test("suggestions cannot count the same packet for two dinners", () => {
  const recipes = [recipe("rice-a", [{ name: "rice", measure: "200 g" }]), recipe("rice-b", [{ name: "rice", measure: "200 g" }]), recipe("beans", [{ name: "beans", measure: "200 g" }])];
  const pantry = [stock("rice", "rice", "200 g"), stock("beans", "beans", "200 g")];
  const result = fillEmptyDays(recipes, pantry, "2026-10-26", {}, "2026-10-22");
  const firstNames = result.additions.slice(0, 2).map((item) => item.planningIngredients[0].name);
  assert.equal(new Set(firstNames).size, 2);
  assert.equal(buildShoppingList(result.additions, pantry)[0].measure, "200 g");
  assert.deepEqual(pantry, [stock("rice", "rice", "200 g"), stock("beans", "beans", "200 g")]);
});

test("weekly reuse keeps the pasta shape in old dinners and distinguishes cans from dry beans", () => {
  const firstDay = "2026-10-26";
  for (const [source, savedLine, nextLine, shared] of [
    [{ name: "400 g any small pasta", measure: "" }, { name: "pasta", measure: "300 g" }, { name: "small pasta", measure: "200 g" }, true],
    [{ name: "400 g any small pasta", measure: "" }, { name: "pasta", measure: "300 g" }, { name: "spaghetti", measure: "200 g" }, false],
    [{ name: "black beans", measure: "1 can" }, { name: "black beans", measure: "1 can" }, { name: "dry black beans", measure: "200 g" }, false],
    [{ name: "dry black beans", measure: "200 g" }, { name: "dry black beans", measure: "200 g" }, { name: "black beans", measure: "1 can" }, false],
  ]) {
    const saved = { ...meal("2026-10-30", recipe("saved", [source])), planningIngredients: [savedLine] };
    const planned = fillEmptyDays([recipe("candidate", [nextLine])], [], firstDay, { [saved.date]: saved }, firstDay);
    assert.equal(planned.reasons[firstDay].includes("Shares ingredients"), shared, `${source.name} / ${nextLine.name}`);
    assert.strictEqual(planned.meals[saved.date], saved);
  }
});

test("use-soon stock leads while ingredient reuse is a preference rather than a fixed choice", () => {
  const urgent = recipe("urgent", [{ name: "rice", measure: "200 g" }, { name: "tomato", measure: "1" }]);
  const covered = recipe("covered", [{ name: "beans", measure: "200 g" }]);
  const result = fillEmptyDays([covered, urgent], [stock("rice", "rice", "200 g", "2026-10-29"), stock("beans", "beans", "200 g")], "2026-10-26", {}, "2026-10-22");
  assert.equal(result.additions[0].recipeId, "urgent");
  assert.match(result.reasons["2026-10-26"], /within three days/);
  const saved = meal("2026-10-30", recipe("saved", [{ name: "onion", measure: "1" }]));
  const choices = [recipe("carrot", [{ name: "carrot", measure: "1" }]), recipe("onion", [{ name: "onion", measure: "1" }])];
  const reuse = fillEmptyDays(choices, [], "2026-10-26", { [saved.date]: saved }, "2026-10-22", () => 0.45);
  assert.equal(reuse.additions[0].recipeId, "onion", "ingredient reuse increases a candidate's chance");
  const variety = fillEmptyDays(choices, [], "2026-10-26", { [saved.date]: saved }, "2026-10-22", () => 0);
  assert.equal(variety.additions[0].recipeId, "carrot", "a new ingredient can still be chosen");
});

test("a fill seed replays independently of catalog order, keeps cooked meals and leaves past weeks untouched", () => {
  const recipes = Array.from({ length: 9 }, (_, index) => recipe(`r${index}`));
  const saved = meal("2026-10-27", recipes[0]);
  saved.status = "cooked";
  saved.completion = { id: "cooked", at: "2026-10-22T10:00:00.000Z", deductions: [] };
  const meals = { [saved.date]: saved };
  const forward = fillEmptyDays(recipes, [], "2026-10-26", meals, "2026-10-22", planningRandom(42));
  const reversed = fillEmptyDays([...recipes].reverse(), [], "2026-10-26", meals, "2026-10-22", planningRandom(42));
  assert.deepEqual(forward.additions.map((item) => item.recipeId), reversed.additions.map((item) => item.recipeId));
  assert.equal(new Set(forward.additions.map((item) => item.recipeId)).size, 6);
  assert.strictEqual(forward.meals[saved.date], saved);
  assert.deepEqual(fillEmptyDays(recipes, [], "2026-10-12", {}, "2026-10-22").additions, []);
});


test("new fill seeds vary both the selection and order while keeping every week repeat-free", () => {
  const recipes = Array.from({ length: 12 }, (_, index) => recipe(`variety-${index}`));
  const firstDinners = new Set(), combinations = new Set(), orders = new Set();
  for (let seed = 0; seed < 32; seed++) {
    const fill = fillEmptyDays(recipes, [], "2026-10-26", {}, "2026-10-22", planningRandom(seed));
    const ids = fill.additions.map((meal) => meal.recipeId);
    assert.equal(ids.length, 7);
    assert.equal(new Set(ids).size, 7);
    firstDinners.add(ids[0]); combinations.add([...ids].sort().join(",")); orders.add(ids.join(","));
  }
  assert.ok(firstDinners.size >= 8, "variety must not be a fixed first dinner with shuffled later slots");
  assert.ok(combinations.size >= 20, "vary which dinners are chosen, not only their order");
  assert.equal(orders.size, 32);
});

test("automatic dinners prefer reviewed mains before pantry-covered sides and retain variety", () => {
  const mains = Array.from({ length: 10 }, (_, i) => recipe(`main-${i}`, [{ name: "beans", measure: "200 g" }]));
  const side = recipe("side", [{ name: "rice", measure: "200 g" }]);
  const metadataByRecipeId = Object.fromEntries([...mains.map(r => [r.id, { coreDinner: true, dinnerRole: "main" }]), [side.id, { coreDinner: false, dinnerRole: "side" }]]);
  const pantry = [stock("rice", "rice", "2 kg", "2026-10-26")];
  const firsts = new Set();
  for (let seed = 0; seed < 12; seed++) {
    const result = fillEmptyDays([side, ...mains], pantry, "2026-10-26", {}, "2026-10-26", planningRandom(seed), { metadataByRecipeId });
    assert.equal(result.additions.length, 7);
    assert.ok(result.additions.every(dinner => dinner.recipeId.startsWith("main-")));
    assert.equal(new Set(result.additions.map(dinner => dinner.recipeId)).size, 7);
    assert.match(result.reasons["2026-10-26"], /Reviewed main.*Pantry covers 0 ingredients; 1 still to buy/);
    firsts.add(result.additions[0].recipeId);
  }
  assert.ok(firsts.size > 3);
  const wider = fillEmptyDays([side, ...mains], pantry, "2026-10-26", {}, "2026-10-26", () => 0, { metadataByRecipeId, preferReviewedMains: false });
  assert.equal(wider.additions[0].recipeId, side.id);
  assert.match(wider.reasons["2026-10-26"], /Reviewed side/);
});

test("main-first fallback can use unknown recipes while known sides and desserts stay out", () => {
  const recipes = [recipe("main"), recipe("unknown"), recipe("side"), recipe("dessert")];
  const metadataByRecipeId = { main: { dinnerRole: "main" }, side: { dinnerRole: "side" }, dessert: { dinnerRole: "dessert" } };
  const result = fillEmptyDays(recipes, [], "2026-10-26", {}, "2026-10-26", () => 0, { metadataByRecipeId });
  assert.deepEqual(result.additions.map(dinner => dinner.recipeId), ["main", "unknown"]);
  assert.match(result.reasons["2026-10-27"], /Dinner role not reviewed/);
});
