import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "quantities" });
after(sources.dispose);
const { canonicalIngredient, parseMeasure, pantryAmountDetails, pantryStockEligibility, formatMeasure, buildShoppingList, consumptionPreview, completeMeal, undoMeal, normalizePlanningIngredient, pastaServingEquivalents, resolvedMealIngredients, sourceCookingIngredient, chickpeaBatchForm, chickpeaFormOptions, createPantryIngredientSelector, dinnerChickpeaReviews, mealPlanningIngredients, mealReadiness, allocateStockForMeals } = await sources.import("app/lib/quantities.ts");

test("an ingredient name only matches an explicitly listed alias", () => {
  for (const name of ["constructor", "__proto__", "constructor, diced"]) {
    assert.equal(canonicalIngredient(name), name);
  }
  assert.equal(canonicalIngredient("tomatoes"), "tomato");
  assert.equal(canonicalIngredient("chopped scallions"), "spring onion");
});

test("shared measures keep the public parser and separate stored precision from display rounding", async () => {
  const measures = await sources.import("app/lib/measures.ts");
  assert.equal(parseMeasure, measures.parseMeasure);
  assert.equal(formatMeasure, measures.formatMeasure);
  const third = parseMeasure("1/3 g").quantity;
  assert.equal(measures.storedQuantity(third), "0.333333333");
  assert.equal(formatMeasure(third, "g"), "0.333333 g");
  assert.equal(measures.storedQuantity(0.000000001), "0.000000001");
  assert.equal(formatMeasure(0.000000001, "ml"), "0 ml");
});

test("planning normalization accepts clear quantities and comparable dual units only", () => {
  for (const [text, expected] of [
    ["200 g flour", { name: "flour", measure: "200 g" }],
    ["½ cup milk", { name: "milk", measure: "120 ml" }],
    ["1 1/2 cups milk", { name: "milk", measure: "360 ml" }],
    ["2 eggs", { name: "egg", measure: "2" }],
    ["1 cup (240 ml) milk", { name: "milk", measure: "240 ml" }],
    ["1 lb (450 g) flour", { name: "flour", measure: "450 g" }],
    ["1 lb (450 g) ziti or other pasta", { name: "ziti or other pasta", measure: "450 g" }],
    ["1 cup (100 ml) milk", { name: "milk", measure: "1 cup (100 ml)" }],
    ["1 cup (120 g) flour", { name: "flour", measure: "1 cup (120 g)" }],
    ["1 cup (230 ml / 250 ml) stock", { name: "stock", measure: "1 cup (230 ml / 250 ml)" }],
  ]) assert.deepEqual(normalizePlanningIngredient({ name: text, measure: "" }), expected);
  for (const text of ["1–2 cups rice", "1-2 cups rice", "Salt to taste", "2 large onions", "200 unknownunits flour", "1 or 2 eggs", "1 lb (450 g) ziti or rice", "1 cup flour and sugar", "1 cup plus 2 tbsp flour", "1 pinch of salt"]) {
    const original = { name: text, measure: "" };
    assert.deepEqual(normalizePlanningIngredient(original), original);
  }
});

test("imported equivalent measures scale and subtract the same stock for each source representation", () => {
  const expected = { name: "oat milk", measure: "120 ml" };
  for (const source of [
    { name: "½ cup (120 ml / 4 fl oz) oat milk", measure: "" },
    { name: "fl oz (120 ml / 1/2 cup) oat milk", measure: "4" },
    { name: "(120 ml) oat milk", measure: "4 fl oz" },
  ]) {
    const planned = meal({ recipe: { ...meal().recipe, ingredients: [source] }, servings: 8,
      planningIngredients: [normalizePlanningIngredient(source)] });
    assert.deepEqual(planned.planningIngredients, [expected]);
    assert.deepEqual(sourceCookingIngredient(source), { ...expected, needsReview: false });
    assert.deepEqual(resolvedMealIngredients(planned), [{ name: "oat milk", measure: "240 ml", needsReview: false }]);
    const stock = [pantry("30 ml", "oat milk")];
    const [row] = buildShoppingList([planned], stock);
    assert.deepEqual([row.requiredMeasure, row.measure, row.needsReview], ["240 ml", "210 ml", false]);
    assert.equal(consumptionPreview(planned, stock).deductions[0].after, "0 ml");
    assert.deepEqual(planned.recipe.ingredients, [source]);
  }
});

test("declared dry pasta equivalents preserve the metric weight, source volume and optional rounded ounce reading", () => {
  const label = "uncooked pasta (suggestion: whole wheat linguine)";
  const sourceName = "serving uncooked pasta (⅔ cup / 75 g / 2.6 oz) (suggestion: whole wheat linguine)";
  for (const source of [
    { name: sourceName, measure: "1" },
    { name: `1 ${sourceName}`, measure: "" },
    { name: sourceName.slice("serving ".length), measure: "1 serving" },
  ]) {
    const original = structuredClone(source);
    assert.deepEqual(pastaServingEquivalents(source), {
      name: label, grams: 75, milliliters: 160, volumeLabel: "⅔ cup", ounceGrams: parseMeasure("2.6 oz").quantity,
    });
    assert.deepEqual(normalizePlanningIngredient(source), { name: label, measure: "75 g" });
    assert.equal(canonicalIngredient(label), "pasta");
    assert.deepEqual(source, original);
  }
  const food = "uncooked penne pasta";
  for (const source of [
    { name: `1 cup (125 g/4.4 oz) ${food}`, measure: "" },
    { name: `cup (125 g/4.4 oz) ${food}`, measure: "1" },
    { name: `(125 g/4.4 oz) ${food}`, measure: "1 cup" },
  ]) {
    assert.deepEqual(pastaServingEquivalents(source), {
      name: food, grams: 125, milliliters: 240, volumeLabel: "1 cup", ounceGrams: parseMeasure("4.4 oz").quantity,
    });
    assert.deepEqual(normalizePlanningIngredient(source), { name: food, measure: "125 g" });
    assert.equal(canonicalIngredient(food), "penne");
  }
  assert.deepEqual(pastaServingEquivalents({ name: "1 serving of dry pasta (2/3 cup / 75 grams)", measure: "" }),
    { name: "dry pasta", grams: 75, milliliters: 160, volumeLabel: "2/3 cup" });
  const third = normalizePlanningIngredient({ name: "1 tsp (1/3 g) uncooked penne", measure: "" });
  assert.equal(parseMeasure(third.measure).quantity, parseMeasure("1/3 g").quantity);
});

test("malformed pasta serving definitions cannot become a count or establish equivalents for other foods", () => {
  for (const name of [
    "serving uncooked pasta (⅔ cup / 75 g / 12 oz)", "serving uncooked pasta (⅔ cup / 75 g / 90 g)",
    "serving uncooked pasta (1/0 cup / 75 g)", "serving uncooked pasta (1 cup / 0 g)",
    "serving uncooked pasta (⅔ cup / 75–100 g)", "serving uncooked pasta (⅔ cup / 75 g or 2 cans)",
    "serving cooked pasta (⅔ cup / 75 g)", "serving uncooked pasta (⅔ cup / 75 g) (suggestion: pasta sauce)",
  ]) {
    const source = { name, measure: "1" };
    assert.equal(pastaServingEquivalents(source), null);
    assert.equal(sourceCookingIngredient(source).needsReview, true, name);
    const old = meal({ recipe: { ...meal().recipe, ingredients: [source] }, planningIngredients: [source] });
    assert.equal(resolvedMealIngredients(old)[0].needsReview, true, name);
  }
  for (const name of ["1 cup (125 g) flour", "1 cup (125 g) cooked penne pasta", "1 cup (125 g) dry pasta sauce",
    "1 cup (125 g) dry rice pasta", "1 cup (125 g) pasta or rice", "1 cup (125 g/40 oz) dry penne pasta"]) {
    const source = { name, measure: "" };
    assert.equal(pastaServingEquivalents(source), null, name);
    assert.equal(sourceCookingIngredient(source).needsReview, true, name);
  }
});

test("old saved pasta servings keep the source snapshot, personal measures and final overrides", () => {
  const source = { name: "serving uncooked pasta (⅔ cup / 75 g / 2.6 oz) (suggestion: whole wheat linguine)", measure: "1" };
  const food = "uncooked pasta (suggestion: whole wheat linguine)";
  const penne = { name: "1 cup (125 g/4.4 oz) uncooked penne pasta", measure: "" };
  for (const [original, stored, personal, overrides, name, amount] of [
    [source, undefined, undefined, {}, food, "150 g"],
    [source, [source], undefined, {}, food, "150 g"],
    [source, [{ ...source, measure: "100 g" }], [0], {}, food, "200 g"],
    [source, [source], [0], {}, food, "2"],
    [source, [source], undefined, { 0: "40 ml" }, food, "40 ml"],
    [penne, [{ name: "uncooked penne pasta", measure: "1 cup (125 g/4.4 oz)" }], undefined, {}, "uncooked penne pasta", "250 g"],
    [penne, [{ name: "uncooked penne pasta", measure: "1 cup" }], [0], {}, "uncooked penne pasta", "480 ml"],
    [source, [{ name: "tomato", measure: "1" }], undefined, {}, "tomato", "2"],
  ]) {
    const dinner = meal({ recipe: { ...meal().recipe, ingredients: [original] }, servings: 8,
      planningIngredients: stored, personalAmountIndices: personal, ingredientOverrides: overrides });
    const before = structuredClone(dinner);
    const [effective] = resolvedMealIngredients(dinner);
    assert.deepEqual([effective.name, effective.measure, effective.needsReview], [name, amount, false]);
    assert.deepEqual(dinner, before);
  }
});

test("a conflicting imported equivalent displays its entered measures until a dinner override resolves it", () => {
  const label = "¼ cup (60 ml / 2 oz)";
  const source = { name: `${label} oat milk`, measure: "" };
  const planned = meal({ recipe: { ...meal().recipe, ingredients: [source] }, servings: 8,
    planningIngredients: [normalizePlanningIngredient(source)] });
  const stock = [pantry("30 ml", "oat milk")];
  const [row] = buildShoppingList([planned], stock);
  assert.deepEqual([row.name, row.requiredMeasure, row.needsReview], ["oat milk", label, true]);
  assert.deepEqual(sourceCookingIngredient(source), { name: "oat milk", measure: label, needsReview: true });
  assert.equal(consumptionPreview(planned, stock).deductions.length, 0);
  const reviewed = { ...planned, ingredientOverrides: { "0": "100 ml" } };
  assert.equal(buildShoppingList([reviewed], stock)[0].measure, "70 ml");
  assert.equal(planned.recipe.ingredients[0].name, `${label} oat milk`);
});

test("a misplaced unit is recovered only from explicit unit syntax in newly captured planning amounts", () => {
  for (const [measure, name, quantity, food] of [
    ["12", "fl oz oat milk", "12 fl oz", "oat milk"],
    ["1", "tbsp. sunflower oil", "15 ml", "sunflower oil"],
    ["1", "lbs (450 g), beetroot with skin removed", "450 g", "beetroot with skin removed"],
    ["2", "fl oz (60 ml) stock (unsalted)", "60 ml", "stock (unsalted)"],
    ["2", "jars of bean paste", "2 jars", "bean paste"],
    ["1", "packet yeast", "1 packet", "yeast"],
    ["2", "bunches kale", "2 bunches", "kale"],
    ["1", "head of celery", "1 head", "celery"],
    ["1", "head red lettuce, torn into pieces", "1 head", "red lettuce, torn into pieces"],
    ["", "1 packet of seeds (for garnish)", "1 packet", "seeds (for garnish)"],
    ["2", "egg whites", "2", "egg whites"],
    ["", "2 egg whites", "2", "egg whites"],
    ["", "2 bottle gourds", "2", "bottle gourds"],
    ["1", "head cheese", "1", "head cheese"],
    ["1", "can opener", "1", "can opener"],
  ]) {
    assert.deepEqual(normalizePlanningIngredient({ name, measure }), { name: food, measure: quantity });
  }
  const old = { name: "fl oz oat milk", measure: "12" };
  const saved = meal({ recipe: { ...meal().recipe, ingredients: [old] }, planningIngredients: [{ ...old }], servings: 8 });
  assert.deepEqual(resolvedMealIngredients(saved), [{ name: old.name, measure: "24", needsReview: false }]);
});

test("ambiguous splits remain reviewable, and matching fluid ounces cover the exact quantity", () => {
  for (const [name, measure] of [
    ["jar salsa or tomatoes", "1"], ["jar paste (150 g concentrate)", "1"], ["fl oz (bad equivalent) milk", "2"], ["fl. oz. stock", "3"],
    ["quart (1 liter) water", "1"], ["pints water", "2"], ["package noodles", "1"],
    ["(400 g) cans of beans", "2"], ["to 3 cups of rice", "1"],
    ["tins of peas", "2"], ["bag (1 pound) frozen spinach", "1"], ["handful of chopped dill", "1"],
  ]) {
    const source = { name, measure };
    const planned = meal({ planningIngredients: [normalizePlanningIngredient(source)], servings: 8 });
    const [row] = buildShoppingList([planned], [pantry("40", name)]);
    assert.deepEqual([row.requiredMeasure, row.needsReview], ["Check source amount", true]);
    assert.equal(row.name, `${measure} ${name}`);
    assert.equal(consumptionPreview(planned, [pantry("40", name)]).deductions.length, 0);
  }
  const planned = meal({ planningIngredients: [normalizePlanningIngredient({ name: "fl oz milk", measure: "1" })] });
  assert.deepEqual(buildShoppingList([planned], [pantry("1 fl oz", "milk")]), []);
});

test("only new meal snapshots use normalized requirements, with overrides taking precedence", () => {
  const original = meal({ recipe: { ...meal().recipe, ingredients: [{ name: "200 g flour", measure: "" }] } });
  assert.equal(buildShoppingList([original], [])[0].needsReview, true);
  const current = { ...original, planningIngredients: original.recipe.ingredients.map(normalizePlanningIngredient), servings: 8 };
  assert.equal(buildShoppingList([current, { ...current, id: "repeat" }], [{ id: "flour", name: "flour", measure: "100 g" }])[0].measure, "700 g");
  assert.equal(buildShoppingList([{ ...current, ingredientOverrides: { "0": "50 g" } }], [])[0].measure, "50 g");
  assert.equal(consumptionPreview(current, [{ id: "flour", name: "flour", measure: "500 g" }]).deductions[0].after, "100 g");
  assert.equal(original.planningIngredients, undefined);
});

test("separately stored amounts do not hide unresolved ingredient choices in new dinners", () => {
  for (const name of ["flour or sugar", "salt and pepper"]) {
    const ingredient = { name, measure: "1 cup" };
    const original = meal({ recipe: { ...meal().recipe, ingredients: [ingredient] }, servings: 8 });
    const current = { ...original, planningIngredients: [ingredient] };
    const stock = [{ id: "stock", name, measure: "1 L" }];
    assert.equal(buildShoppingList([original], stock).length, 0, "older meals retain their calculations");
    const [item] = buildShoppingList([current], stock);
    assert.equal(item.needsReview, true);
    assert.equal(item.requiredMeasure, "1 cup", "an unresolved choice is not automatically scaled");
    assert.equal(consumptionPreview(current, stock).deductions.length, 0);
    const reviewed = { ...current, ingredientOverrides: { "0": "100 ml" } };
    assert.equal(buildShoppingList([reviewed], [])[0].measure, "100 ml");
    assert.equal(buildShoppingList([reviewed], [])[0].needsReview, false);
  }
});

function meal(overrides = {}) {
  return {
    id: "meal-1", date: "2026-10-20", recipeId: "recipe-1", title: "Rice bowl",
    recipe: { id: "recipe-1", title: "Rice bowl", ingredients: [{ name: "Rice", measure: "400 g" }], instructions: [], tags: [], image: null, category: "", cuisine: "", source: { name: "", url: "" }, sourceUrl: "" },
    baseServings: 4, servings: 4, batches: 1, locked: false, status: "planned", ingredientOverrides: {},
    ...overrides,
  };
}

function pantry(measure = "300 g", name = "rice", id = "rice-stock") {
  return { id, name, measure };
}

function state(planned = meal(), stock = [pantry("1 kg")]) {
  return { schemaVersion: 2, pantry: stock, meals: { [planned.date]: planned }, shoppingChecked: {}, migratedLegacy: false };
}

test("reviewed garlic preparations compare explicit clove counts without counting heads or unmeasured garlic", () => {
  for (const [name, measure, count] of [
    ["garlic cloves, minced", "2", 2], ["garlic, crushed", "1 clove", 1],
    ["4 cloves of garlic, smashed and chopped", "", 4], ["6 cloves of garlic, peeled", "", 6],
    ["garlic cloves, minced or crushed", "4", 4], ["medium cloves of garlic, chopped or crushed", "4", 4],
    ["large clove garlic, minced", "1", 1], ["garlic", "1 clove finely chopped", 1],
  ]) {
    const source = { name, measure };
    const planned = meal({ recipe: { ...meal().recipe, ingredients: [source] } });
    for (const batch of [pantry("3 cloves", "garlic"), pantry("3", "garlic cloves")]) {
      const others = [pantry("1 head", "garlic", "bulb"), pantry("2", "garlic", "unknown-unit"),
        pantry("1 tsp", "minced garlic", "spoon"), pantry("10 cloves", "roasted garlic", "roasted"),
        pantry("10 cloves", "garlic powder", "powder"), pantry("10 cloves", "garlic paste", "paste"),
        pantry("10 cloves", "cloves", "spice"), { ...pantry("5 cloves", "garlic", "past"), useBy: "2026-10-19" }];
      const stock = [...others, batch];
      const [row] = resolvedMealIngredients(planned);
      assert.equal(row.measure, formatMeasure(count, "clove"), name);
      assert.equal(row.needsReview, false, name);
      const items = buildShoppingList([planned], stock, planned.date);
      assert.deepEqual(items.map(item => item.measure), count > 3 ? [formatMeasure(count - 3, "clove")] : [], name);
      const complete = completeMeal(state(planned, stock), planned.date, true, planned.date + "T12:00:00Z");
      assert.deepEqual(complete.pantry.slice(0, -1), others, name);
      assert.equal(complete.pantry.at(-1).measure, formatMeasure(Math.max(0, 3 - count), "clove"), name);
      assert.deepEqual(undoMeal(complete, planned.date).pantry, stock, name);
      assert.deepEqual(complete.meals[planned.date].recipe.ingredients, [source]);
    }
  }
  for (const line of [{ name: "garlic cloves, minced", measure: "1–2" },
    { name: "2–3 cloves of crushed garlic", measure: "" }]) {
    const planned = meal({ recipe: { ...meal().recipe, ingredients: [line] } });
    assert.equal(resolvedMealIngredients(planned)[0].needsReview, true);
    assert.deepEqual(consumptionPreview(planned, [pantry("3 cloves", "garlic")]).deductions, []);
  }
});

test("old garlic snapshots keep personal measures and dinner edits and share clove stock across dinners", () => {
  const source = { name: "garlic cloves, minced", measure: "2" };
  const original = meal({ recipe: { ...meal().recipe, ingredients: [source] }, planningIngredients: [source] });
  const personal = { ...original, servings: 2, planningIngredients: [{ ...source, measure: "6 g" }], personalAmountIndices: [0] };
  assert.equal(resolvedMealIngredients(personal)[0].measure, "3 g");
  assert.equal(resolvedMealIngredients({ ...personal, ingredientOverrides: { 0: "3 cloves" } })[0].measure, "3 cloves");
  assert.equal(resolvedMealIngredients({ ...personal, ingredientOverrides: { 0: "3" } })[0].measure, "3 cloves");
  const later = { ...original, id: "later", date: "2026-10-21" };
  assert.deepEqual(buildShoppingList([later, original], [pantry("3", "garlic cloves")], original.date)
    .map(item => [item.requiredMeasure, item.pantryMeasure, item.measure]), [["4 cloves", "3 cloves", "1 clove"]]);
  const batch = pantry("3", "garlic cloves");
  const completed = completeMeal(state(original, [batch]), original.date, true);
  const replacement = { ...batch, name: "garlic", measure: "3" };
  const restored = undoMeal({ ...completed, pantry: [replacement] }, original.date);
  assert.deepEqual(restored.pantry[0], replacement);
  assert.deepEqual(restored.pantry.slice(1).map(item => [item.name, item.measure]), [["garlic cloves", "2 cloves"]]);

  const old = { ...original, status: "cooked", completion: { id: "old", at: original.date + "T12:00:00Z",
    deductions: [{ pantryId: "old-batch", before: "3", after: "1" }] } };
  assert.deepEqual(undoMeal(state(old, []), old.date).pantry, [pantry("2 cloves", source.name, "old-batch")]);
  const withEgg = { ...old, recipe: { ...old.recipe, ingredients: [source, { name: "egg", measure: "2" }] },
    planningIngredients: [source, { name: "egg", measure: "2" }] };
  assert.deepEqual(undoMeal(state(withEgg, []), old.date).pantry, []);
});

test("only available whole garlic gets a visible count-the-cloves reminder for an unmet dinner", () => {
  const source = { name: "garlic cloves, minced", measure: "2" };
  const planned = meal({ recipe: { ...meal().recipe, ingredients: [source] } });
  for (const batch of [pantry("1 head", "garlic"), pantry("1 bulb", "garlic"), pantry("1", "garlic bulb"), pantry("1", "head of garlic"),
    pantry("", "2 garlic bulbs")]) {
    assert.deepEqual(createPantryIngredientSelector([batch])([source.name]), [batch]);
    const [missing] = buildShoppingList([planned], [batch], planned.date);
    assert.equal(missing.measure, "2 cloves");
    assert.match(missing.preparationNote, /count the cloves/i);
    assert.equal(missing.needsReview, true);
    assert.ok(missing.sources[0].reviewWarnings.includes(missing.preparationNote));
    assert.deepEqual(consumptionPreview(planned, [batch]).deductions, []);
    assert.deepEqual(buildShoppingList([planned], [batch, pantry("2 cloves", "garlic", "loose")], planned.date), []);
    const [past] = buildShoppingList([planned], [{ ...batch, useBy: "2026-10-19" }], planned.date);
    assert.equal(past.preparationNote, undefined);
  }
  for (const batch of [pantry("1 jar", "garlic paste"), pantry("2 tbsp", "garlic powder"), pantry("3", "garlic"),
    pantry("0 bulbs", "garlic"), pantry("0", "garlic head"), pantry("1", "black garlic bulb")]) {
    const [missing] = buildShoppingList([planned], [batch], planned.date);
    assert.equal(missing.measure, "2 cloves");
    assert.equal(missing.preparationNote, undefined);
  }
  const later = { ...planned, date: "2026-10-21", id: "later" };
  const stock = [pantry("2 cloves", "garlic", "loose"), { ...pantry("1", "garlic bulb"), useBy: planned.date }];
  const [nextDay] = buildShoppingList([planned, later], stock, planned.date);
  assert.equal(nextDay.measure, "2 cloves");
  assert.equal(nextDay.preparationNote, undefined);
});

const chickpeaSource = { name: "150 g of dry or 500 g of cooked chickpeas", measure: "" };
function stew(form, overrides = {}) {
  return meal({ recipe: { ...meal().recipe, ingredients: [chickpeaSource] }, baseServings: 6, servings: 6,
    ...(form ? { chickpeaChoices: [{ sourceName: chickpeaSource.name, ingredientIndex: 0, form }] } : {}), ...overrides });
}

test("a saved stew asks once per dinner and only its other ingredients can spend stock until a form is chosen", () => {
  const pending = stew();
  const dated = { ...pantry("1 kg", "dried chickpeas", "dry"), useBy: pending.date };
  const second = { ...pending, id: "another", date: "2026-10-21", servings: 3 };
  const rows = buildShoppingList([pending, second], [dated], pending.date);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].key, rows[1].key);
  assert.deepEqual(rows.map(row => row.measure).sort(), ["150 g dry or 500 g cooked", "75 g dry or 250 g cooked"]);
  assert.ok(rows.every(row => row.pantryMeasure === "0" && row.sources.length === 1 && row.sources[0].chickpeaReview.form === null));
  const ready = mealReadiness(pending, [dated], pending.date);
  assert.deepEqual([ready.coverage, ready.useSoonCoverage, ready.reviewCount], [0, 0, 1]);
  const withRice = { ...pending, recipe: { ...pending.recipe, ingredients: [chickpeaSource, { name: "rice", measure: "20 g" }] } };
  assert.deepEqual(consumptionPreview(withRice, [dated, pantry("100 g")], pending.date).deductions.map(change => change.pantryId), ["rice-stock"]);
});

test("dry and cooked stew choices use only the selected grams and identify compatible bare batches", () => {
  const stock = [pantry("100 g", "chickpeas, dried", "dry"), pantry("250 g", "cooked chickpeas", "cooked"),
    pantry("300 g", "Chickpeas", "bare"), pantry("1 can", "chickpeas", "can"),
    { ...pantry("800 g", "chickpeas", "expired"), useBy: "2026-10-01" }];
  for (const [form, missing] of [["dry", "50 g"], ["cooked", "250 g"]]) {
    const dinner = stew(form);
    const item = buildShoppingList([dinner], stock, dinner.date)[0];
    assert.equal(item.name, `${form} chickpeas`);
    assert.equal(item.measure, missing);
    assert.deepEqual(item.sources[0].chickpeaReview.bareBatches.map(batch => batch.id), ["bare"]);
    const initial = state(dinner, stock);
    const finished = completeMeal(initial, dinner.date, true, dinner.date + "T12:00:00Z", dinner.date);
    assert.deepEqual(finished.meals[dinner.date].completion.deductions.map(change => change.pantryId), [form]);
    assert.deepEqual(undoMeal(finished, dinner.date).pantry, stock);
    const identified = stock.map(batch => batch.id === "bare" ? { ...batch, name: `${form} chickpeas` } : batch);
    assert.deepEqual(buildShoppingList([dinner], identified, dinner.date), []);
  }
  const changed = completeMeal(state(stew("dry"), stock), stew().date, true);
  const renamed = { ...changed, pantry: changed.pantry.map(batch => batch.id === "dry" ? { ...batch, name: "chickpeas" } : batch) };
  const restored = undoMeal(renamed, stew().date);
  assert.equal(restored.pantry.find(batch => batch.id === "dry").measure, "0 g");
  assert.ok(restored.pantry.some(batch => batch.name === "chickpeas, dried" && batch.measure === "100 g"));
});

test("selected stews reserve stock once across the week while pending dinners keep an independent review", () => {
  const dry = stew("dry");
  const later = stew("dry", { id: "later", date: "2026-10-21" });
  const pending = stew(undefined, { id: "pending", date: "2026-10-22" });
  const stock = [pantry("100 g", "uncooked chickpeas", "dry")];
  const dinners = [pending, later, dry];
  const rows = buildShoppingList(dinners, stock, dry.date);
  const buy = rows.find(row => row.name === "dry chickpeas");
  assert.equal(buy.requiredMeasure, "300 g");
  assert.equal(buy.measure, "200 g");
  assert.deepEqual(buy.mealDates, [dry.date, later.date]);
  assert.deepEqual(rows.find(row => row.name === "Chickpeas").mealDates, [pending.date]);
  assert.deepEqual(allocateStockForMeals(dinners, stock, dry.date).allocations.map(a => a.deductions.length), [1, 0, 0]);
  assert.deepEqual(buildShoppingList(dinners, [pantry("155 g", "dried chickpeas", "dry")], dry.date)
    .find(row => row.name === "dry chickpeas").mealDates, [later.date]);
  const other = meal({ id: "plain", date: later.date, recipe: { ...meal().recipe, ingredients: [{ name: "chickpeas", measure: "200 g" }] } });
  const withBare = buildShoppingList([dry, other], [pantry("200 g", "chickpeas", "bare")], dry.date);
  assert.deepEqual(withBare[0].sources[0].chickpeaReview.bareBatches, []);
});

test("custom chickpea amounts remain inert until explicitly applied to the chosen form", () => {
  const personal = { planningIngredients: [{ ...chickpeaSource, measure: "600 g" }], personalAmountIndices: [0], servings: 3 };
  for (const [custom, expected] of [[personal, "300 g"], [{ ...personal, ingredientOverrides: { "0": "70 g" } }, "70 g"]]) {
    const pending = stew(undefined, custom);
    assert.equal(dinnerChickpeaReviews(pending)[0].savedAmount, expected);
    const dry = stew("dry", custom);
    const applied = { ...dry, chickpeaChoices: [{ ...dry.chickpeaChoices[0], useSavedAmount: true }] };
    assert.equal(resolvedMealIngredients(dry)[0].measure, "75 g");
    assert.equal(resolvedMealIngredients(applied)[0].measure, expected);
    assert.equal(buildShoppingList([applied], [])[0].measure, expected);
    assert.equal(resolvedMealIngredients(stew("cooked", custom))[0].measure, "250 g");
    assert.equal(resolvedMealIngredients(pending)[0].measure, "75 g dry or 250 g cooked");
  }
  assert.deepEqual(chickpeaFormOptions(chickpeaSource.name), { dryMeasure: "150 g", cookedMeasure: "500 g" });
  const split = { name: "of dry or 500 g of cooked chickpeas", measure: "150 g" };
  assert.deepEqual(normalizePlanningIngredient(split), chickpeaSource);
  assert.equal(sourceCookingIngredient(split).needsChickpeaChoice, true);
  const splitDinner = stew(undefined, { recipe: { ...meal().recipe, ingredients: [split] }, planningIngredients: [split], servings: 3 });
  const stock = [pantry("300 g", "cooked chickpeas", "leftovers")];
  assert.deepEqual(createPantryIngredientSelector(stock)(mealPlanningIngredients(splitDinner).map(line => line.name)), stock);
  assert.equal(resolvedMealIngredients(splitDinner)[0].measure, "75 g dry or 250 g cooked");
  const selected = { ...splitDinner, chickpeaChoices: [{ sourceName: split.name, ingredientIndex: 0, form: "cooked" }] };
  assert.deepEqual(resolvedMealIngredients(selected)[0], { name: "cooked chickpeas", measure: "250 g", needsReview: false });
  assert.equal(consumptionPreview(selected, stock, selected.date).deductions[0].after, "50 g");
  for (const name of ["150 g dry or 500 g cooked chickpea flour", "2 cups cooked chickpeas or a 15 oz can", "dry or cooked chickpeas"]) {
    assert.equal(chickpeaFormOptions(name), null, name);
  }
  for (const [name, form] of [["cooked chickpeas", "cooked"], ["chickpeas (uncooked)", "dry"],
    ["canned chickpeas", "canned"], ["chickpea flour", null], ["chickpeas", "unidentified"]]) assert.equal(chickpeaBatchForm(name), form);
});

const cookedOrCanned = { measure: "2 cups", name: "cooked chickpeas (garbanzo beans), drained or 1 can (15 ounces) chickpeas, rinsed and drained" };
function garbanzoStew(form, overrides = {}) {
  return meal({ recipe: { ...meal().recipe, title: "Garbanzo Bean Stew", ingredients: [cookedOrCanned] },
    ...(form ? { chickpeaChoices: [{ sourceName: cookedOrCanned.name, ingredientIndex: 0, form }] } : {}), ...overrides });
}

test("the split Garbanzo Bean Stew source keeps cooked volume and 15 oz can count as explicit alternatives", () => {
  const full = [cookedOrCanned.measure, cookedOrCanned.name].join(" ");
  const options = { cookedMeasure: "2 cups", cannedMeasure: "1 can" };
  assert.deepEqual(chickpeaFormOptions(full), options);
  for (const suspect of [full.replace("15 ounces", "12 ounces"), full.replace("15 ounces", "15 fluid ounces"),
    full.replace("cups", "g"), full.replace("cooked chickpeas", "dry chickpeas"), full.replace("drained or", "drained and")]) {
    assert.equal(chickpeaFormOptions(suspect), null);
  }
  for (const sourceLine of [cookedOrCanned, { name: full, measure: "" }]) {
    const planned = garbanzoStew(undefined, { servings: 2, recipe: { ...meal().recipe, ingredients: [sourceLine] } });
    const [resolved] = resolvedMealIngredients(planned);
    assert.deepEqual(resolved, { name: "Chickpeas", measure: "1 cup cooked or 0.5 cans (15 oz)", needsReview: true, needsChickpeaChoice: true,
      preparationNote: "Drain cooked chickpeas. If using canned chickpeas, rinse and drain them." });
    assert.deepEqual(sourceCookingIngredient(sourceLine), { ...resolved, measure: "2 cups cooked or 1 can (15 oz)" });
    const [review] = dinnerChickpeaReviews(planned);
    assert.equal(review.dryMeasure, undefined);
    assert.deepEqual([review.cookedMeasure, review.cannedMeasure, review.form], ["1 cup", "0.5 cans", null]);
    const stock = [pantry("2 cups", "cooked garbanzo beans", "loose"), pantry("2 cans", "canned chickpeas (15 oz)", "cans")];
    assert.equal(mealReadiness(planned, stock).coverage, 0);
    assert.deepEqual(consumptionPreview(planned, stock, planned.date).deductions, []);
    assert.deepEqual(buildShoppingList([planned], stock)[0].sources[0].ingredientIndexes, [0]);
    assert.deepEqual(planned.recipe.ingredients[0], sourceLine);
  }
});

test("choosing cooked chickpeas uses only the loose measured batch and restores its original cup unit", () => {
  const chosen = garbanzoStew("cooked");
  const stock = [pantry("1 cup", "cooked garbanzo beans, drained", "loose"), pantry("2 cups", "dry chickpeas", "dry"),
    pantry("1 cup", "garbanzo beans", "bare"), pantry("1 can", "canned chickpeas (15 oz)", "canned"),
    pantry("14 oz", "cooked chickpeas", "mass")];
  const [row] = buildShoppingList([chosen], stock, chosen.date);
  assert.deepEqual([row.name, row.measure, row.pantryMeasure], ["cooked chickpeas", "240 ml", "240 ml"]);
  assert.equal(resolvedMealIngredients(chosen)[0].preparationNote, "Drain the cooked chickpeas.");
  assert.deepEqual(row.sources[0].chickpeaReview.bareBatches.map(item => item.id), ["bare"]);
  const cooked = completeMeal(state(chosen, stock), chosen.date, true, chosen.date + "T12:00:00Z", chosen.date);
  assert.deepEqual(cooked.meals[chosen.date].completion.deductions.map(item => item.pantryId), ["loose"]);
  assert.deepEqual(undoMeal(cooked, chosen.date).pantry, stock);
});

test("choosing canned chickpeas uses only counted 15 oz cans and keeps unsized batches available for identification", () => {
  const chosen = garbanzoStew("canned");
  const named = "canned chickpeas (15 oz)";
  for (const label of [named, "15-ounce can of chickpeas", "canned garbanzo beans (15 ounces)", "chickpeas (15 oz)", "garbanzo beans (15 oz can)"]) {
    const stock = [pantry("0.5 cans", label, "sized"), pantry("3 cans", "canned chickpeas", "unsized"),
      pantry("1 can", "garbanzo beans", "unsized-garbanzos"), pantry("3 cans", "canned chickpeas (14 oz)", "wrong-size"),
      pantry("2 cans (29 ounces)", "canned chickpeas", "wrong-size-in-amount"), pantry("1 can (15 oz)", "chickpeas", "needs-count-edit"),
      pantry("1 kg", named, "wrong-unit"), pantry("4 cups", "cooked chickpeas", "cooked"),
      { ...pantry("4 cans", named, "expired"), useBy: "2026-10-01" }];
    const [row] = buildShoppingList([chosen], stock, chosen.date);
    assert.deepEqual([row.name, row.measure, row.pantryMeasure], [named, "0.5 cans", "0.5 cans"]);
    assert.deepEqual(row.sources[0].chickpeaReview.bareBatches.map(item => item.id), ["unsized", "unsized-garbanzos", "needs-count-edit", "wrong-unit"]);
    assert.equal(resolvedMealIngredients(chosen)[0].preparationNote, "Rinse and drain the canned chickpeas.");
    const cooked = completeMeal(state(chosen, stock), chosen.date, true, chosen.date + "T12:00:00Z", chosen.date);
    assert.deepEqual(cooked.meals[chosen.date].completion.deductions.map(item => item.pantryId), ["sized"]);
    assert.deepEqual(undoMeal(cooked, chosen.date).pantry, stock);
    const identified = stock.map(item => item.id === "unsized" ? { ...item, name: named } : item);
    assert.deepEqual(buildShoppingList([chosen], identified, chosen.date), []);
  }
  const custom = garbanzoStew("canned", { servings: 2, ingredientOverrides: { "0": "1.5 cans" } });
  assert.equal(resolvedMealIngredients(custom)[0].measure, "0.5 cans");
  custom.chickpeaChoices[0].useSavedAmount = true;
  assert.equal(resolvedMealIngredients(custom)[0].measure, "1.5 cans");
  custom.ingredientOverrides[0] = "300 g";
  assert.equal(resolvedMealIngredients(custom)[0].needsReview, true);
  assert.deepEqual(consumptionPreview(custom, [pantry("1 kg", named)], chosen.date).deductions, []);
});

test("sized chickpea can balances are reserved once and can supply a recipe asking for an ordinary can", () => {
  const first = garbanzoStew("canned", { servings: 2 });
  const next = { ...first, id: "second", date: "2026-10-21", servings: 4 };
  const named = "canned chickpeas (15 oz)";
  const stocked = [pantry("1 can", named, "sized")];
  const [row] = buildShoppingList([next, first], stocked, first.date);
  assert.deepEqual([row.name, row.measure, row.mealDates], [named, "0.5 cans", [next.date]]);
  const ordinaryLine = { name: "chickpeas, rinsed and drained", measure: "1 can" };
  const ordinary = meal({ recipe: { ...first.recipe, ingredients: [ordinaryLine] } });
  assert.deepEqual(buildShoppingList([ordinary], stocked, first.date), []);
  const both = { ...first, servings: 4, recipe: { ...first.recipe, ingredients: [cookedOrCanned, ordinaryLine] } };
  assert.deepEqual(buildShoppingList([both], [...stocked, pantry("1 can", "chickpeas", "unsized")], first.date), []);
});

test("legacy pantry entries with a package count in the name are offered for correction before they can cover the stew", () => {
  const chosen = garbanzoStew("canned");
  const stock = [pantry("", "1 (15 oz) can of chickpeas", "legacy"), pantry("", "1 (29 oz) can of chickpeas", "large"),
    pantry("1 (15 oz) can", "chickpeas", "count-in-note")];
  const [row] = buildShoppingList([chosen], stock, chosen.date);
  assert.equal(row.measure, "1 can");
  assert.deepEqual(row.sources[0].chickpeaReview.bareBatches.map(batch => batch.id), ["legacy", "count-in-note"]);
  assert.deepEqual(consumptionPreview(chosen, stock, chosen.date).deductions, []);
  const fullLine = [cookedOrCanned.measure, cookedOrCanned.name].join(" ");
  assert.deepEqual(createPantryIngredientSelector(stock)([fullLine]).map(batch => batch.id), ["legacy", "count-in-note"]);
  const counted = stock.map(batch => batch.id === "legacy" ? { ...batch, measure: "1 can" } : batch);
  assert.deepEqual(buildShoppingList([chosen], counted, chosen.date), []);
  assert.equal(stock[0].measure, "");
});

test("repeated planned occurrences aggregate before pantry is subtracted once", () => {
  const items = buildShoppingList([meal(), meal({ id: "meal-2", date: "2026-10-21" })], [pantry()]);
  assert.equal(items.length, 1);
  assert.equal(items[0].requiredMeasure, "800 g");
  assert.equal(items[0].pantryMeasure, "300 g");
  assert.equal(items[0].measure, "500 g");
  assert.equal(items[0].needsReview, false);
  assert.deepEqual(items[0].mealDates, ["2026-10-20", "2026-10-21"]);
  assert.equal(buildShoppingList([meal(), meal({ status: "cooked" })], [pantry()])[0].measure, "100 g");
});

test("review rows retain every contributing date without changing shopping identity", () => {
  const first = meal({ ingredientOverrides: { "0": "as needed" } });
  const second = meal({ id: "another", date: "2026-10-22", ingredientOverrides: { "0": "as needed" } });
  const row = buildShoppingList([second, first, { ...first, status: "cooked" }], [])[0];
  assert.equal(row.needsReview, true);
  assert.deepEqual(row.mealDates, ["2026-10-20", "2026-10-22"]);
  assert.equal(row.key, buildShoppingList([first, second], [])[0].key);
});

test("shopping review tracks specific source lines as a shared grocery row splits and merges", () => {
  const first = meal();
  first.recipe.ingredients = [
    { name: "Onion", measure: "1" }, { name: "Rice", measure: "to taste" },
    { name: "Rice", measure: "20 g" }, { name: "Rice", measure: "to taste" },
  ];
  const second = meal({ id: "meal-2", date: "2026-10-21", ingredientOverrides: { "0": "to taste" } });
  const stock = [pantry("50 g")];
  const rows = overrides => buildShoppingList([second, { ...first, ingredientOverrides: overrides }], stock, first.date);
  const source = (meal, ingredientIndexes) => ({ mealId: meal.id, date: meal.date, ingredientIndexes, reviewWarnings: [] });
  const review = rows({}).find(row => row.name === "Rice" && row.needsReview);
  assert.equal(review.key, JSON.stringify(["rice", "review", "to taste", [1, 1, 1]]));
  assert.deepEqual(review.sources, [source(first, [1, 3]), source(second, [0])]);

  const after = rows({ "3": "200 g" }).filter(row => row.name === "Rice");
  const measured = after.find(row => !row.needsReview);
  assert.equal(measured.key, JSON.stringify(["rice", "mass", 220, 170]));
  assert.equal(measured.measure, "170 g");
  assert.deepEqual(measured.sources, [source(first, [2, 3])]);
  assert.deepEqual(after.find(row => row.needsReview).sources, [source(first, [1]), source(second, [0])]);
  assert.deepEqual(rows({}).find(row => row.key === review.key).sources, review.sources);
});

test("review warnings only describe mismatched stock usable on the selected date", () => {
  const first = meal(), second = meal({ id: "meal-2", date: "2026-10-22" });
  const stock = [
    { ...pantry("1 cup"), useBy: first.date },
    { ...pantry("1 kg", "cooked rice", "leftovers"), useBy: first.date },
  ];
  const [row] = buildShoppingList([second, first], stock, first.date);
  assert.equal(row.measure, "800 g");
  assert.match(row.sources[0].reviewWarnings.join(" "), /Cooked and uncooked amounts are kept separate/);
  assert.match(row.sources[0].reviewWarnings.join(" "), /cannot be compared.*800 g across these dinners/);
  assert.deepEqual(row.sources[1].reviewWarnings, []);
  const [unavailable] = buildShoppingList([meal({ recipe: null })], [], first.date);
  assert.deepEqual(unavailable.sources, [{ date: first.date, mealId: first.id, ingredientIndexes: [], reviewWarnings: [] }]);
});

test("mass conversions aggregate and volume never converts into mass", () => {
  const first = meal({ ingredientOverrides: { "0": "500 g" } });
  const second = meal({ id: "meal-2", ingredientOverrides: { "0": ".5 kg" } });
  assert.equal(buildShoppingList([first, second], [])[0].measure, "1000 g");
  const incompatible = buildShoppingList([first], [pantry("2 cups")])[0];
  assert.equal(incompatible.measure, "500 g");
  assert.equal(incompatible.needsReview, true);
  assert.equal(consumptionPreview(first, [pantry("2 cups")]).deductions.length, 0);
});

test("parser handles mixed and Unicode fractions, compatible units and isolated counts", () => {
  assert.deepEqual(parseMeasure("1 1/2 kg"), { quantity: 1500, unit: "g", dimension: "mass" });
  assert.deepEqual(parseMeasure("1½ kg"), { quantity: 1500, unit: "g", dimension: "mass" });
  assert.deepEqual(parseMeasure("½ cup"), { quantity: 120, unit: "ml", dimension: "volume" });
  assert.deepEqual(parseMeasure("2 tbsp"), { quantity: 30, unit: "ml", dimension: "volume" });
  assert.deepEqual(parseMeasure("3 cloves"), { quantity: 3, unit: "clove", dimension: "count:clove" });
  assert.notEqual(parseMeasure("1 can").dimension, parseMeasure("1 clove").dimension);
  assert.equal(formatMeasure(2, "can"), "2 cans");
  assert.equal(formatMeasure(1, "bunch"), "1 bunch");
  for (const value of ["to taste", "a little", "1-2 kg", "1–2 cups", "1 to 2", "about 2 g", "1/0 cup", "2 large", "", "-3 g"]) {
    assert.equal(parseMeasure(value), null, value);
  }
});

test("pantry amount details distinguish measured amounts, isolated package counts, unknown notes and empty stock", () => {
  for (const [measure, parsed] of [
    [".5 kg", { quantity: 500, unit: "g", dimension: "mass" }],
    ["½ cup", { quantity: 120, unit: "ml", dimension: "volume" }],
    ["2 cans", { quantity: 2, unit: "can", dimension: "count:can" }],
    ["1 packet", { quantity: 1, unit: "packet", dimension: "count:packet" }],
    ["2", { quantity: 2, unit: "count", dimension: "count" }],
  ]) {
    const details = pantryAmountDetails(measure);
    assert.equal(details.kind, "known", measure);
    assert.deepEqual(details.parsed, parsed, measure);
    assert.ok(details.explanation.length > 0);
  }
  for (const measure of ["2 cans", "1 jar", "3 bottles", "1 packet"]) {
    assert.match(pantryAmountDetails(measure).explanation, /package count/i);
    assert.match(pantryAmountDetails(measure).explanation, /not converted/);
  }
  for (const measure of ["", "   ", "some", "to taste", "none", "about 2 g", "1-2 kg", "1/0 cup", "-1 g", "1 bag", "0 bags", "2 cans (400 g each)"]) {
    const details = pantryAmountDetails(measure);
    assert.equal(details.kind, "unknown", measure);
    assert.equal(details.parsed, null, measure);
    assert.match(details.explanation, /enter a measured amount/i);
    if (measure.trim()) assert.ok(details.explanation.includes(measure), "retain the note in its explanation");
  }
  for (const measure of ["0", "0 g", "0.0 kg", "0/2 cups", "0 cans", "0 packets"]) {
    const details = pantryAmountDetails(measure);
    assert.equal(details.kind, "empty", measure);
    assert.equal(details.parsed.quantity, 0, measure);
    assert.match(details.explanation, /zero.*excluded/);
  }
});

test("pantry eligibility excludes zero and past dates, but does not promise quantities for eligible notes", () => {
  const today = "2030-01-10";
  for (const measure of ["200 g", "1 can", "", "some", "0 bags"]) {
    for (const useBy of [undefined, today, "2030-01-11"]) {
      assert.deepEqual(pantryStockEligibility({ ...pantry(measure), ...(useBy ? { useBy } : {}) }, today), { eligible: true, reason: null });
    }
    const expired = pantryStockEligibility({ ...pantry(measure), useBy: "2030-01-09" }, today);
    assert.equal(expired.eligible, false);
    assert.match(expired.reason, /2030-01-09.*past.*2030-01-10.*excluded/);
  }
  for (const measure of ["0", "0 g", "0 cups", "0 cans"]) {
    const empty = pantryStockEligibility(pantry(measure), today);
    assert.equal(empty.eligible, false);
    assert.match(empty.reason, /zero/);
  }
});

test("canonical keys used by purchase history remain literal and accent sensitive", () => {
  for (const [name, key] of [
    ["  TOMATOES  ", "tomato"], ["scallions", "spring onion"], ["courgettes", "zucchini"],
    ["large onions, finely chopped", "onion"], ["rice", "rice"], ["dry rice", "rice"],
    ["rice (cooked)", "cooked rice"], ["raw chicken", "uncooked chicken"],
    ["dried chickpeas", "chickpea"], ["dried basil", "dried basil"],
    ["rice vinegar", "rice vinegar"], ["rice flour", "rice flour"], ["eggplant", "eggplant"],
    ["cooked or raw rice", "cooked or raw rice"], ["cooked raw rice", "cooked raw rice"],
    ["CRÈME FRAÎCHE", "crème fraîche"], ["CREME FRAICHE", "creme fraiche"],
    ["cre\u0300me frai\u0302che", "crème fraîche"],
  ]) assert.equal(canonicalIngredient(name), key, name);
});

test("canonical matching is exact, with a small explicit plural alias set", () => {
  assert.equal(canonicalIngredient("  TOMATOES  "), "tomato");
  assert.notEqual(canonicalIngredient("rice"), canonicalIngredient("rice vinegar"));
  assert.notEqual(canonicalIngredient("olive oil"), canonicalIngredient("oil"));
  assert.equal(buildShoppingList([meal()], [pantry("500 g", "rice vinegar")])[0].measure, "400 g");
});

test("reviewed size and cutting descriptions match while material food differences stay separate", () => {
  for (const [description, food] of [
    ["any small pasta", "small pasta"], ["medium zucchini, grated", "zucchini"],
    ["large onions, finely chopped", "onion"], ["cheese, grated", "cheese"],
    ["carrots, thinly sliced", "carrot"], ["cooked medium zucchini, grated", "cooked zucchini"],
  ]) assert.equal(canonicalIngredient(description), canonicalIngredient(food), description);
  for (const [description, food] of [
    ["any small pasta", "pasta"], ["cooked zucchini, grated", "zucchini"], ["dried tomato, chopped", "tomato"],
    ["canned tomatoes, chopped", "tomato"], ["cheese, melted", "cheese"],
    ["onion, chopped or cooked", "onion"], ["onion and garlic, minced", "onion"],
    ["ground beef", "beef"], ["large eggs", "egg"], ["rice flour", "rice"],
  ]) assert.notEqual(canonicalIngredient(description), canonicalIngredient(food), description);
});

test("preparation identities match equivalent wording without merging cooked and uncooked quantities", () => {
  for (const names of [
    ["rice", "raw rice", "uncooked rice", "rice, uncooked", "dry rice", "rice (raw)"],
    ["cooked rice", "rice, cooked", "rice,cooked", "rice cooked", "rice (cooked)", "rice(cooked)"],
    ["chickpea", "dried chickpeas", "uncooked chickpeas"],
    ["cooked chickpea", "chickpeas, cooked"],
    ["raw chicken", "chicken, uncooked"],
  ]) for (const name of names) assert.equal(canonicalIngredient(name), canonicalIngredient(names[0]), name);
  for (const [a, b] of [
    ["rice", "cooked rice"], ["cooked rice", "uncooked rice"], ["pasta", "cooked pasta"],
    ["dried chickpeas", "cooked chickpeas"], ["dried basil", "basil"], ["dried mushrooms", "mushroom"],
    ["dried apples", "apple"], ["canned beans", "beans"], ["rice flour", "rice"],
    ["cooked or uncooked rice", "cooked rice"], ["cooked raw rice", "cooked rice"],
  ]) assert.notEqual(canonicalIngredient(a), canonicalIngredient(b), `${a} / ${b}`);
  assert.deepEqual(normalizePlanningIngredient({ name: "200 g uncooked rice", measure: "" }), { name: "uncooked rice", measure: "200 g" });
});

test("shopping and completion allocate only the requested preparation and explain mismatches", () => {
  const cooked = meal({ recipe: { ...meal().recipe, ingredients: [{ name: "Rice, cooked", measure: "400 g" }] } });
  const stock = [pantry("1 kg"), pantry("100 g", "cooked rice", "leftovers")];
  const [item] = buildShoppingList([cooked], stock);
  assert.equal(item.measure, "300 g");
  assert.equal(item.pantryMeasure, "100 g");
  assert.equal(item.needsReview, true);
  assert.match(item.preparationNote, /Cooked and uncooked amounts are kept separate/);
  const preview = consumptionPreview(cooked, stock);
  assert.deepEqual(preview.deductions.map((d) => d.pantryId), ["leftovers"]);
  const initial = state(cooked, stock);
  const completed = completeMeal(initial, cooked.date, true);
  assert.equal(completed.pantry[0].measure, "1 kg");
  assert.equal(completed.pantry[1].measure, "0 g");
  assert.deepEqual(undoMeal(completed, cooked.date).pantry, stock);
  const uncooked = meal({ recipe: { ...meal().recipe, ingredients: [{ name: "uncooked rice", measure: "400 g" }] } });
  assert.equal(buildShoppingList([uncooked], stock).length, 0);
  assert.deepEqual(consumptionPreview(uncooked, stock).deductions.map((d) => d.pantryId), ["rice-stock"]);
  const combined = buildShoppingList([cooked, uncooked], []);
  assert.equal(combined.length, 2);
  assert.deepEqual(combined.map((row) => row.measure), ["400 g", "400 g"]);
});

test("catalog grains and picked-through lentils draw only from the matching dry staple", () => {
  for (const [name, measure, dry, cooked, other, missing] of [
    ["instant rice", "1 cup", "uncooked instant rice", "cooked instant rice", "rice", "120 ml"],
    ["converted rice", "2 cups", "converted rice (dry)", "cooked converted rice", "instant rice", "360 ml"],
    ["instant couscous", "2 cups", "dry instant couscous", "cooked instant couscous", "couscous", "360 ml"],
    ["dried lentils, picked through", "1½ cups", "dry lentils", "cooked lentils", "red lentils", "240 ml"],
  ]) {
    const source = { name, measure };
    const dinner = meal({ recipe: { ...meal().recipe, ingredients: [source] } });
    const stock = [pantry("3 cups", other, "other"), pantry("2 cups", cooked, "cooked"), pantry("½ cup", dry, "dry")];
    const [item] = buildShoppingList([dinner], stock);
    assert.deepEqual([item.pantryMeasure, item.measure], ["120 ml", missing], name);
    assert.ok(item.preparationNote.includes(cooked), name);
    assert.deepEqual(consumptionPreview(dinner, stock).deductions.map(deduction => deduction.pantryId), ["dry"], name);
    assert.deepEqual(buildShoppingList([dinner], [pantry(measure, dry)]), [], name);
    assert.deepEqual(dinner.recipe.ingredients, [source]);
  }
  for (const [name, distinct] of [
    ["dried beans, picked through", "dried beans"], ["lentil flour, picked through", "lentil flour"],
    ["lentils, picked through or cooked", "lentils"], ["dry converted rice flour", "converted rice flour"],
    ["instant rice", "converted rice"], ["instant rice", "ready-to-eat rice"],
  ]) assert.notEqual(canonicalIngredient(name), canonicalIngredient(distinct), name);
});

test("packaging and counts are separate and a pantry record is counted only once", () => {
  const planned = meal({ ingredientOverrides: { "0": "3 cans" } });
  const items = buildShoppingList([planned], [pantry("1 can"), pantry("1 can"), pantry("4 cloves", "rice", "cloves-stock")]);
  assert.equal(items[0].requiredMeasure, "3 cans");
  assert.equal(items[0].measure, "2 cans");
  assert.equal(items[0].needsReview, true);
  const preview = consumptionPreview(planned, [pantry("1 can"), pantry("1 can")]);
  assert.equal(preview.deductions.length, 1);
  assert.equal(preview.deductions[0].after, "0 cans");
});

test("unknown pantry never eliminates requirements and unknown recipe amounts stay reviewable", () => {
  const known = buildShoppingList([meal()], [pantry("some")])[0];
  assert.equal(known.measure, "400 g");
  assert.equal(known.needsReview, true);
  const unknown = meal({ servings: 8, ingredientOverrides: {} });
  unknown.recipe.ingredients = [{ name: "Rice", measure: "to taste" }];
  const review = buildShoppingList([unknown, unknown], [pantry("10 kg")])[0];
  assert.equal(review.needsReview, true);
  assert.match(review.measure, /2 occurrences/);
  assert.ok(review.notes.some((note) => note.includes("× 2")));
  assert.equal(consumptionPreview(unknown, [pantry("10 kg")]).deductions.length, 0);
  const originalKey = buildShoppingList([unknown], [])[0].key;
  assert.equal(originalKey, buildShoppingList([{ ...unknown, date: "2026-10-25", title: "Renamed meal" }], [])[0].key);
  assert.notEqual(originalKey, buildShoppingList([{ ...unknown, servings: 4 }], [])[0].key);
});

test("portions and batches scale requirements, while manual overrides are final meal amounts", () => {
  assert.equal(buildShoppingList([meal({ servings: 8 })], [])[0].measure, "800 g");
  assert.equal(buildShoppingList([meal({ baseServings: null, servings: null, batches: 3 })], [])[0].measure, "1200 g");
  assert.equal(buildShoppingList([meal({ servings: 8, ingredientOverrides: { "0": "500 g" } })], [])[0].measure, "500 g");
});

test("check keys are stable for equivalent requirements and invalidate changed amounts", () => {
  const initial = buildShoppingList([meal()], [pantry()])[0];
  assert.equal(initial.key, buildShoppingList([meal()], [pantry(".3 kg")])[0].key);
  assert.notEqual(initial.key, buildShoppingList([meal()], [pantry("200 g")])[0].key);
  assert.notEqual(initial.key, buildShoppingList([meal({ servings: 8 })], [pantry()])[0].key);
  const a = meal();
  const b = meal({ id: "meal-2", date: "2026-10-21" });
  assert.equal(buildShoppingList([a, b], [])[0].key, buildShoppingList([b, a], [])[0].key);
});

test("completion is idempotent, records exact before/after, and excludes cooked meals", () => {
  const initial = state();
  const cooked = completeMeal(initial, "2026-10-20", true, "2026-10-20T12:00:00Z");
  assert.equal(initial.pantry[0].measure, "1 kg");
  assert.equal(cooked.pantry[0].measure, "600 g");
  assert.deepEqual(cooked.meals["2026-10-20"].completion.deductions, [{ pantryId: "rice-stock", name: "rice", before: "1 kg", after: "600 g" }]);
  assert.equal(cooked.meals["2026-10-20"].completion.id, "2026-10-20:meal-1");
  assert.strictEqual(completeMeal(cooked, "2026-10-20", true), cooked);
  assert.equal(buildShoppingList(Object.values(cooked.meals), cooked.pantry).length, 0);
  assert.equal(completeMeal(initial, "2026-10-20", false).pantry[0].measure, "1 kg");
});

test("consumption never goes negative and distributes deductions across available stock", () => {
  const result = consumptionPreview(meal(), [pantry("100 g"), pantry(".2 kg", "Rice", "rice-2"), pantry("to taste", "Rice", "rice-3")]);
  assert.equal(result.deductions.length, 2);
  assert.deepEqual(result.deductions.map((deduction) => deduction.after), ["0 g", "0 g"]);
  assert.ok(result.notes.some((note) => note.includes("100 g not covered by quantified, compatible pantry stock")));
  assert.ok(result.notes.some((note) => note.includes("to taste") && note.includes("enter a measured amount")));
});

test("undo restores arithmetic deltas, preserving subsequent pantry edits", () => {
  const cooked = completeMeal(state(), "2026-10-20", true);
  const restored = undoMeal(cooked, "2026-10-20");
  assert.equal(restored.pantry[0].measure, "1000 g");
  assert.equal(restored.meals["2026-10-20"].status, "planned");
  assert.equal(restored.meals["2026-10-20"].completion, undefined);
  assert.strictEqual(undoMeal(restored, "2026-10-20"), restored);
  const edited = { ...cooked, pantry: [pantry("2 kg")] };
  assert.equal(undoMeal(edited, "2026-10-20").pantry[0].measure, "2400 g");
});

test("undo restores deleted stock with the consumed delta and original identity", () => {
  const cooked = completeMeal(state(), "2026-10-20", true);
  const undone = undoMeal({ ...cooked, pantry: [] }, "2026-10-20");
  assert.deepEqual(undone.pantry, [pantry("400 g")]);
  assert.equal(undone.meals["2026-10-20"].status, "planned");
  assert.strictEqual(undoMeal(undone, "2026-10-20"), undone);
});

test("undo retains incompatible stock edits and restores consumed amount in a unique new row", () => {
  const cooked = completeMeal(state(), "2026-10-20", true);
  for (const edited of [pantry("some"), pantry("2 cups"), pantry("1 kg", "rice vinegar")]) {
    const undone = undoMeal({ ...cooked, pantry: [edited] }, "2026-10-20");
    assert.deepEqual(undone.pantry[0], edited);
    assert.equal(undone.pantry.length, 2);
    assert.notEqual(undone.pantry[1].id, edited.id);
    assert.equal(undone.pantry[1].name, "rice");
    assert.equal(undone.pantry[1].measure, "400 g");
    assert.strictEqual(undoMeal(undone, "2026-10-20"), undone);
    const collision = pantry("7 cans", "beans", undone.pantry[1].id);
    const collided = undoMeal({ ...cooked, pantry: [edited, collision] }, "2026-10-20");
    assert.deepEqual(collided.pantry.slice(0, 2), [edited, collision]);
    assert.equal(new Set(collided.pantry.map((stock) => stock.id)).size, 3);
  }
});

test("legacy deduction names are inferred only from an unambiguous recipe identity", () => {
  const cooked = completeMeal(state(), "2026-10-20", true);
  delete cooked.meals["2026-10-20"].completion.deductions[0].name;
  assert.deepEqual(undoMeal({ ...cooked, pantry: [] }, "2026-10-20").pantry, [pantry("400 g", "Rice")]);
  cooked.meals["2026-10-20"].recipe.ingredients.push({ name: "Salt", measure: "20 g" });
  assert.deepEqual(undoMeal({ ...cooked, pantry: [] }, "2026-10-20").pantry, []);
});
