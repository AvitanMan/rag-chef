import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "pantry-semantics" });
after(sources.dispose);
const { parseMeasure, pantryAmountDetails, pantryStockEligibility, allocateMealStock, allocateStockForMeals, buildShoppingList, mealReadiness, resolvedMealIngredients, consumptionPreview, completeMeal, undoMeal } = await sources.import("app/lib/quantities.ts");
const { recipePantryDetails } = await sources.import("app/lib/recipe-browser.ts");
const { availablePantryNames } = await sources.import("app/lib/kitchen-stock.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const TODAY = "2030-01-10";
const NOW = new Date(`${TODAY}T12:00:00`).toISOString();
const recipe = (name = "rice", measure = "200 g") => ({
  id: "recipe", title: "Dinner", ingredients: [{ name, measure }], instructions: ["Follow source directions."],
  tags: [], image: null, category: "Dinner", cuisine: "", source: { name: "Test", url: "https://example.invalid/recipe" }, sourceUrl: "https://example.invalid/recipe",
});
const meal = (name = "rice", measure = "200 g", batches = 1, date = TODAY) => ({ ...createPlannedMeal(date, recipe(name, measure)), id: "dinner", batches });
const stock = (name, measure, useBy, id = "stock") => ({ id, name, measure, ...(useBy ? { useBy } : {}) });
const kitchen = (dinner, pantry) => ({ schemaVersion: 2, pantry, meals: { [dinner.date]: dinner }, shoppingChecked: {}, migratedLegacy: false });
const counts = ({ coveredCount, partialCount, missingCount, reviewCount }) => [coveredCount, partialCount, missingCount, reviewCount];

test("Pad Thai counts scallions across saved dinners and restores the batch after cooking", () => {
  const source = { name: "chopped green onions", measure: "4" };
  const first = { ...meal(source.name, source.measure), planningIngredients: [{ ...source }] };
  const later = { ...first, id: "later", date: "2030-01-11" };
  assert.deepEqual(buildShoppingList([first], [stock("scallions", "4")], TODAY), []);
  const [single] = buildShoppingList([first], [stock("green onions", "3")], TODAY);
  assert.deepEqual([single.requiredMeasure, single.pantryMeasure, single.measure], ["4", "3", "1"]);

  const pantry = [stock("onions", "8", TODAY, "yellow"), stock("scallions", "5", undefined, "scallions")];
  const [weekly] = buildShoppingList([later, first], pantry, TODAY);
  assert.deepEqual([weekly.requiredMeasure, weekly.pantryMeasure, weekly.measure], ["8", "5", "3"]);
  const allocations = allocateStockForMeals([later, first], pantry, TODAY).allocations;
  assert.deepEqual(allocations.map(row => [row.date, row.deductions[0].before, row.deductions[0].after]),
    [[first.date, "5", "1"], [later.date, "1", "0"]]);
  assert.deepEqual(resolvedMealIngredients(first), [{ ...source, needsReview: false }]);
  const cooked = completeMeal(kitchen(first, pantry), TODAY, true, NOW);
  assert.deepEqual(cooked.pantry, [pantry[0], { ...pantry[1], measure: "1" }]);
  assert.deepEqual(cooked.meals[TODAY].recipe.ingredients, [source]);
  assert.deepEqual(undoMeal(cooked, TODAY).pantry, pantry);
});

test("Pad Thai keeps uncounted scallions reviewable and other onion products separate", () => {
  const dinner = meal("chopped green onions", "4");
  for (const measure of ["1 bunch", ""]) {
    const pantry = [stock("spring onions", measure)];
    assert.deepEqual(recipePantryDetails(dinner.recipe, pantry).matched, ["chopped green onions"]);
    const [row] = buildShoppingList([dinner], pantry, TODAY);
    assert.deepEqual([row.measure, row.pantryMeasure, row.needsReview], ["4", "0", true], measure);
    assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, []);
  }
  const others = ["onions", "chives", "onion powder", "green onion powder", "chopped green onions or chives"]
    .map(name => stock(name, "4", undefined, name));
  assert.deepEqual(recipePantryDetails(dinner.recipe, others).matched, []);
  assert.equal(buildShoppingList([dinner], others, TODAY)[0].measure, "4");
  assert.deepEqual(consumptionPreview(dinner, others, TODAY).deductions, []);
});

test("Parmesan matches both ways and keeps the batch and recipe names through Undo", () => {
  for (const [required, onHand] of [["Parmesan cheese", "Parmesan"], ["Parmesan", "Parmesan cheese"]]) {
    const dinner = meal(required, "30 g");
    const pantry = [stock(onHand, "15 g")];
    assert.equal(buildShoppingList([dinner], pantry, TODAY)[0].measure, "15 g");
    const cooked = completeMeal(kitchen(dinner, pantry), TODAY, true, NOW);
    assert.deepEqual(cooked.pantry, [stock(onHand, "0 g")]);
    assert.equal(cooked.meals[TODAY].recipe.ingredients[0].name, required);
    assert.deepEqual(undoMeal(cooked, TODAY).pantry, pantry);
  }
});

test("different products and incompatible measures cannot cover Parmesan or drained tuna", () => {
  for (const [required, onHand, amount, review] of [
    ["Parmesan cheese", "Parmesan", "", true], ["Parmesan cheese", "Parmesan", "30 ml", true],
    ["Parmesan cheese", "cheese", "30 g", false], ["Parmesan cheese", "vegan Parmesan", "30 g", false],
    ["Parmesan cheese", "Parmesan rind", "30 g", false], ["canned tuna, drained", "canned tuna", "30 g", false],
    ["canned tuna, drained", "canned tuna, drained", "1 can", true],
  ]) {
    const dinner = meal(required, "30 g");
    const pantry = [stock(onHand, amount)];
    const [row] = buildShoppingList([dinner], pantry, TODAY);
    assert.deepEqual([row.measure, row.needsReview], ["30 g", review], onHand);
    assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, [], onHand);
  }
});

test("cooked serving cues, dry pasta shapes and rinsing reuse the matching pantry batch", () => {
  for (const [source, required, onHand, amount] of [
    ["hot cooked rice", "2 cups", "cooked rice", "2 cups"],
    ["cooked, cooled white long-grain rice", "2 cups", "cooked white long-grain rice", "2 cups"],
    ["cooked black quinoa, cooled", "1 cup", "black quinoa, cooked", "1 cup"],
    ["2 cups cooked and cooled rice", "", "cooked rice", "2 cups"],
    ["black quinoa, cooked and cooled", "1 cup", "cooked black quinoa", "1 cup"],
    ["dried orzo pasta", "1 pound", "orzo", "1 pound"],
    ["½ lb (227 g) dry elbow macaroni", "", "elbow macaroni", "227 g"],
    ["uncooked penne pasta", "125 g", "penne", "125 g"],
    ["red lentils, rinsed", "1 cup", "dry red lentils", "1 cup"],
    ["washed quinoa", "1 cup", "quinoa", "1 cup"],
  ]) {
    const dinner = meal(source, required);
    const pantry = [stock(onHand, amount)];
    assert.deepEqual(recipePantryDetails(dinner.recipe, [onHand]).matched, [source], source);
    assert.equal(allocateMealStock(dinner, pantry, TODAY).coverage, 1, source);
    assert.deepEqual(buildShoppingList([dinner], pantry, TODAY), [], source);
    const completed = completeMeal(kitchen(dinner, pantry), TODAY, true, NOW);
    assert.equal(completed.meals[TODAY].completion.deductions[0].name, onHand, source);
    assert.deepEqual(completed.meals[TODAY].recipe.ingredients, [{ name: source, measure: required }], source);
    assert.equal(allocateMealStock(dinner, undoMeal(completed, TODAY).pantry, TODAY).coverage, 1, source);
  }
});

test("serving cues preserve cooking state, variety and distinct products", () => {
  for (const [required, onHand] of [
    ["hot cooked rice", "raw rice"], ["hot rice", "cooked rice"],
    ["cooked brown rice, cooled", "cooked white rice"], ["cooked black quinoa, cooled", "quinoa"],
    ["cooked rice noodles, cooled", "cooked rice"], ["hot cooked rice flour", "cooked rice"],
    ["dry elbow macaroni", "cooked elbow macaroni"], ["fresh egg pasta", "dry pasta"],
    ["dry whole wheat penne pasta", "penne"], ["orzo pasta salad", "orzo"],
    ["cooked red lentils, rinsed", "red lentils"], ["red lentils, soaked", "red lentils"],
    ["washed quinoa", "quinoa flour"], ["washed quinoa", "cooked quinoa"], ["red lentils", "green lentils"],
  ]) {
    const dinner = meal(required);
    const pantry = [stock(onHand, "200 g")];
    assert.equal(recipePantryDetails(dinner.recipe, [onHand]).coverage, 0, required);
    assert.deepEqual(allocateMealStock(dinner, pantry, TODAY).deductions, [], required);
    assert.equal(buildShoppingList([dinner], pantry, TODAY)[0].measure, "200 g", required);
  }
});

test("an alternative involving a serving cue still needs review", () => {
  const dinner = meal("2 cups cooked and cooled rice or quinoa", "");
  const pantry = [stock("cooked rice", "2 cups")];
  assert.deepEqual(allocateMealStock(dinner, pantry, TODAY).deductions, []);
  assert.equal(mealReadiness(dinner, pantry, TODAY).reviewCount, 1);
  assert.equal(buildShoppingList([dinner], pantry, TODAY)[0].needsReview, true);
});

test("open pasta choices use one source amount across discovery, Shopping, cooking and Undo", () => {
  const skillet = "uncooked pasta, such as macaroni, elbows, or wagon wheels";
  for (const [name, measure, display, required, onHand] of [
    ["1 lb (450 g) ziti or other pasta", "", "ziti or other pasta", "450 g", "ziti"],
    ["1 lb (450 g) ziti or other pasta", "", "ziti or other pasta", "450 g", "pasta"],
    ["1 lb (450 g) ziti or other pasta", "", "ziti or other pasta", "450 g", "dry penne"],
    ["pasta (ideally penne)", "500 grams", "pasta (ideally penne)", "500 g", "fusilli"],
    ["pasta (ideally whole wheat penne)", "500 g", "pasta (ideally whole wheat penne)", "500 g", "whole wheat penne"],
    [skillet, "1 cup", skillet, "240 ml", "wagon wheels"],
    [skillet, "1 cup", skillet, "240 ml", "elbows"],
    [skillet, "1 cup", skillet, "240 ml", "spaghetti"],
  ]) {
    const dinner = meal(name, measure);
    const pantry = [stock(onHand, required)];
    assert.deepEqual(resolvedMealIngredients(dinner), [{ name: display, measure: required, needsReview: false }]);
    assert.deepEqual(recipePantryDetails(dinner.recipe, pantry).matched, [name]);
    assert.equal(mealReadiness(dinner, pantry, TODAY).coveredCount, 1);
    assert.deepEqual(buildShoppingList([dinner], pantry, TODAY), []);
    const completed = completeMeal(kitchen(dinner, pantry), TODAY, true, NOW);
    assert.deepEqual(completed.meals[TODAY].completion.deductions.map(row => [row.pantryId, row.name, row.before]),
      [["stock", onHand, required]]);
    assert.deepEqual(completed.meals[TODAY].recipe.ingredients, [{ name, measure }]);
    assert.deepEqual(undoMeal(completed, TODAY).pantry, pantry);
  }
});

test("an open pasta choice keeps its measured shortage and the actual stock batch behind each deduction", () => {
  const dinner = meal("1 lb (450 g) ziti or other pasta", "");
  const pantry = [
    stock("spaghetti", "150 g", TODAY, "dry"),
    stock("cooked ziti", "400 g", undefined, "leftovers"),
    stock("penne", "some", undefined, "unknown"),
    stock("macaroni", "2 cups", undefined, "volume"),
    stock("pasta sauce", "500 g", undefined, "sauce"),
  ];
  const allocation = allocateMealStock(dinner, pantry, TODAY);
  assert.deepEqual(allocation.deductions.map(row => row.pantryId), ["dry"]);
  const [shortage] = buildShoppingList([dinner], pantry, TODAY);
  assert.deepEqual([shortage.requiredMeasure, shortage.pantryMeasure, shortage.measure], ["450 g", "150 g", "300 g"]);
  assert.deepEqual(shortage.sources[0].ingredientIndexes, [0]);
  assert.equal(shortage.needsReview, true);
  assert.equal(mealReadiness(dinner, pantry, TODAY).shopping[0].measure, "300 g");
});

test("old unresolved pasta lines recover source amounts and honor final dinner and personal amounts", () => {
  const name = "1 lb (450 g) ziti or other pasta";
  const original = { ...meal(name, "", 2), planningIngredients: [{ name, measure: "" }] };
  for (const [dinner, expected] of [
    [original, "900 g"],
    [{ ...original, planningIngredients: undefined }, "900 g"],
    [{ ...original, ingredientOverrides: { 0: "80 g" } }, "80 g"],
    [{ ...original, planningIngredients: [{ name, measure: "200 g" }], personalAmountIndices: [0] }, "400 g"],
  ]) {
    const snapshot = structuredClone(dinner);
    assert.deepEqual(resolvedMealIngredients(dinner), [{ name: "ziti or other pasta", measure: expected, needsReview: false }]);
    assert.deepEqual(buildShoppingList([dinner], [stock("pasta", expected)], TODAY), []);
    assert.deepEqual(dinner, snapshot);
  }
});

test("a different food, cooking state or unverified pasta wording still needs review", () => {
  for (const name of ["ziti or rice", "ziti or cooked pasta", "pasta, such as macaroni or rice", "ziti or other pasta sauce",
    "agnolotti or ravioli", "cooked fettuccine or angel hair pasta"]) {
    const dinner = meal(name, "200 g"), pantry = [stock("ziti", "200 g")];
    assert.deepEqual(recipePantryDetails(dinner.recipe, pantry).matched, []);
    assert.deepEqual(allocateMealStock(dinner, pantry, TODAY).deductions, []);
    assert.equal(buildShoppingList([dinner], pantry, TODAY)[0].needsReview, true);
  }
});

test("an unspecified pasta amount permits discovery and waits for the dinner amount before deducting", () => {
  const name = "Penne or your favourite pasta", dinner = meal(name, "");
  const pantry = [stock("fusilli", "500 g")];
  assert.deepEqual(recipePantryDetails(dinner.recipe, pantry).matched, [name]);
  assert.equal(mealReadiness(dinner, pantry, TODAY).reviewCount, 1);
  assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, []);
  assert.equal(buildShoppingList([dinner], pantry, TODAY)[0].needsReview, true);
  const reviewed = { ...dinner, ingredientOverrides: { 0: "200 g" } };
  assert.equal(mealReadiness(reviewed, pantry, TODAY).coveredCount, 1);
  assert.equal(consumptionPreview(reviewed, pantry, TODAY).deductions[0].after, "300 g");
});

const mushroomPasta = "serving uncooked pasta (⅔ cup / 75 g / 2.6 oz) (suggestion: whole wheat linguine)";

test("a source-defined pasta serving accepts any one of the recipe's stated measures", () => {
  const dinner = meal(mushroomPasta, "1");
  for (const [name, amount] of [["whole wheat linguine", "75 g"], ["dry penne", "⅔ cup"], ["pasta", "2.6 oz"]]) {
    const pantry = [stock(name, amount)];
    assert.deepEqual(recipePantryDetails(dinner.recipe, pantry).matched, [mushroomPasta]);
    assert.deepEqual(counts(mealReadiness(dinner, pantry, TODAY)), [1, 0, 0, 0], amount);
    assert.deepEqual(buildShoppingList([dinner], pantry, TODAY), [], amount);
    const completed = completeMeal(kitchen(dinner, pantry), TODAY, true, NOW);
    assert.equal(parseMeasure(completed.pantry[0].measure).quantity, 0, amount);
    assert.deepEqual(completed.meals[TODAY].recipe.ingredients, [{ name: mushroomPasta, measure: "1" }]);
    assert.deepEqual(undoMeal(completed, TODAY).pantry, pantry, amount);
  }
});

test("mixed pantry measures cover one serving only once and leave the remaining weight on Shopping", () => {
  const dinner = meal(mushroomPasta, "1");
  const cups = stock("whole wheat linguine", "⅓ cup", TODAY, "measuring-cup");
  const grams = stock("penne", "20 g", undefined, "weighed-box");
  const cooked = stock("cooked pasta", "1 cup", undefined, "leftover");
  const unknown = stock("spaghetti", "some", undefined, "unknown");
  const pantry = [cups, grams, cooked, unknown];
  const [missing] = buildShoppingList([dinner], pantry, TODAY);
  assert.deepEqual([missing.requiredMeasure, missing.pantryMeasure, missing.measure], ["75 g", "57.5 g", "17.5 g"]);
  const allocated = allocateMealStock(dinner, pantry, TODAY);
  assert.ok(Math.abs(allocated.useSoonCoverage - 0.5) < 1e-8);
  assert.deepEqual(allocated.deductions.map(row => [row.pantryId, row.before]), [[cups.id, cups.measure], [grams.id, grams.measure]]);
  assert.deepEqual(allocated.pantry.slice(2), [cooked, unknown]);
  const completed = completeMeal(kitchen(dinner, pantry), TODAY, true, NOW);
  assert.deepEqual(completed.meals[TODAY].completion.deductions, allocated.deductions);
  assert.deepEqual(undoMeal(completed, TODAY).pantry, pantry);
  const [onlyCup] = buildShoppingList([dinner], [cups], TODAY);
  assert.equal(onlyCup.measure, "37.5 g");
  assert.equal(onlyCup.needsReview, false, "the stated cup measure is comparable");
});

test("source-defined measures can be reserved twice without reinterpreting the remaining ounces", () => {
  const first = meal(mushroomPasta, "1");
  const later = { ...meal(mushroomPasta, "1", 1, "2030-01-11"), id: "later" };
  const pantry = [stock("whole wheat linguine", "5.2 oz")];
  const result = allocateStockForMeals([later, first], pantry, TODAY);
  assert.deepEqual(result.allocations.map(row => row.coverage), [1, 1]);
  assert.equal(parseMeasure(result.pantry[0].measure).quantity, 0);
  assert.deepEqual(buildShoppingList([first, later], pantry, TODAY), []);

  const cooked = completeMeal(kitchen(first, pantry), TODAY, true, NOW);
  assert.equal(cooked.pantry[0].measure, "2.6 oz");
  assert.deepEqual(completeMeal(cooked, TODAY, true, NOW), cooked);
  const edited = { ...cooked, pantry: [{ ...cooked.pantry[0], measure: "3.5 oz" }] };
  const restored = undoMeal(edited, TODAY);
  assert.equal(restored.pantry[0].measure, "6.1 oz");
  assert.deepEqual(undoMeal(restored, TODAY), restored);
});

test("each pasta line uses its own source measurements and shape", () => {
  const serving = meal(mushroomPasta, "1");
  const baked = meal("1 cup (125 g/4.4 oz) uncooked penne pasta", "");
  for (const measure of ["1 cup", "125 g", "4.4 oz"]) {
    assert.deepEqual(buildShoppingList([baked], [stock("penne", measure)], TODAY), []);
  }
  assert.deepEqual(allocateMealStock(baked, [stock("linguine", "1 cup")], TODAY).deductions, []);
  const [bakedHalf] = buildShoppingList([baked], [stock("penne", "½ cup")], TODAY);
  assert.equal(bakedHalf.measure, "62.5 g");
  const [servingPart] = buildShoppingList([serving], [stock("penne", "½ cup")], TODAY);
  assert.equal(servingPart.measure, "18.75 g");
  const otherPenne = { ...meal("1 cup (100 g/3.5 oz) uncooked penne pasta", "", 1, "2030-01-11"), id: "later-penne" };
  const [weeklyPenne] = buildShoppingList([baked, otherPenne], [stock("penne", "1½ cups")], TODAY);
  assert.deepEqual([weeklyPenne.requiredMeasure, weeklyPenne.pantryMeasure, weeklyPenne.measure], ["225 g", "175 g", "50 g"]);

  // A second, ordinary mass requirement never acquires this recipe's cup equivalent.
  const plain = { ...meal("uncooked pasta", "75 g", 1, "2030-01-11"), id: "plain" };
  const pantry = [stock("linguine", "320 ml")];
  const result = allocateStockForMeals([plain, serving], pantry, TODAY);
  assert.deepEqual(result.allocations.map(row => row.coverage), [1, 0]);
  assert.equal(parseMeasure(result.pantry[0].measure).quantity, 160);
  const [missing] = buildShoppingList([serving, plain], pantry, TODAY);
  assert.equal(missing.measure, "75 g");
  assert.equal(missing.needsReview, true);
  assert.match(missing.sources.find(source => source.mealId === plain.id).reviewWarnings.join(" "), /cannot be compared/);

  const both = { ...serving, recipe: { ...serving.recipe, ingredients: [...serving.recipe.ingredients, ...plain.recipe.ingredients] },
    planningIngredients: [...serving.planningIngredients, ...plain.planningIngredients] };
  const [sameDinnerMissing] = buildShoppingList([both], pantry, TODAY);
  assert.equal(sameDinnerMissing.measure, "75 g");
  assert.equal(sameDinnerMissing.needsReview, true);
});

test("saved pasta amounts take precedence over the source serving equivalents", () => {
  const original = meal(mushroomPasta, "1", 2);
  const legacy = { ...original, planningIngredients: [{ name: mushroomPasta, measure: "1" }] };
  const dry = [stock("linguine", "150 g")];
  for (const dinner of [legacy, { ...legacy, planningIngredients: undefined }]) {
    assert.deepEqual(buildShoppingList([dinner], dry, TODAY), []);
    assert.equal(resolvedMealIngredients(dinner)[0].measure, "150 g");
  }
  const personal = { ...legacy, planningIngredients: [{ name: mushroomPasta, measure: "100 g" }], personalAmountIndices: [0] };
  assert.equal(resolvedMealIngredients(personal)[0].measure, "200 g");
  assert.equal(buildShoppingList([personal], dry, TODAY)[0].measure, "50 g");
  assert.deepEqual(allocateMealStock(personal, [stock("linguine", "2 cups")], TODAY).deductions, []);
  const overridden = { ...personal, ingredientOverrides: { 0: "1 cup" } };
  assert.equal(resolvedMealIngredients(overridden)[0].measure, "240 ml");
  assert.deepEqual(buildShoppingList([overridden], [stock("linguine", "1 cup")], TODAY), []);
  assert.deepEqual(allocateMealStock(overridden, dry, TODAY).deductions, []);
});

test("a named pasta choice preserves the only compatible unit for another line in the same dinner", () => {
  const baked = meal("1 cup (125 g/4.4 oz) uncooked penne pasta", "");
  for (const [plainAmount, firstStock, alternateStock] of [
    ["75 g", "75 g", "1 cup"], ["1 cup", "1 cup", "125 g"],
  ]) {
    const plain = meal("pasta", plainAmount);
    const both = { ...baked, recipe: { ...baked.recipe, ingredients: [...baked.recipe.ingredients, ...plain.recipe.ingredients] },
      planningIngredients: [...baked.planningIngredients, ...plain.planningIngredients] };
    const pantry = [stock("penne", firstStock, undefined, "a"), stock("penne", alternateStock, undefined, "b")];
    assert.deepEqual(buildShoppingList([both], pantry, TODAY), [], plainAmount);
    assert.equal(allocateMealStock(both, pantry, TODAY).coverage, 1);
  }
  for (const [early, later] of [["125 g", "1 cup"], ["1 cup", "125 g"]]) {
    const pantry = [stock("penne", later, undefined, "a"), stock("penne", early, TODAY, "b")];
    const allocation = allocateMealStock(baked, pantry, TODAY);
    assert.deepEqual(allocation.deductions.map(row => row.pantryId), ["b"]);
    assert.equal(allocation.useSoonCoverage, 1);
  }
});

test("an older saved dinner recovers its small pasta shape while keeping personal amounts and overrides", () => {
  for (const [name, measure] of [["400 g any small pasta", ""], ["any small pasta", "400 g"]]) {
    const saved = { ...meal(name, measure, 2), planningIngredients: [{ name: "pasta", measure: "300 g" }], personalAmountIndices: [0] };
    for (const [overrides, required] of [[{}, "600 g"], [{ 0: "500 g" }, "500 g"]]) {
      const dinner = { ...saved, ingredientOverrides: overrides };
      const original = structuredClone(dinner);
      const generic = [stock("pasta", required)];
      assert.deepEqual(resolvedMealIngredients(dinner), [{ name: "any small pasta", measure: required, needsReview: false }]);
      assert.equal(mealReadiness(dinner, generic, TODAY).coverage, 0);
      assert.equal(buildShoppingList([dinner], generic, TODAY)[0].measure, required);
      assert.deepEqual(consumptionPreview(dinner, generic, TODAY).deductions, []);
      const matching = [stock("elbow macaroni", required)];
      assert.equal(mealReadiness(dinner, matching, TODAY).coverage, 1);
      const completed = completeMeal(kitchen(dinner, matching), TODAY, true, NOW);
      assert.equal(completed.meals[TODAY].completion.deductions[0].name, "elbow macaroni");
      assert.equal(allocateMealStock(dinner, undoMeal(completed, TODAY).pantry, TODAY).coverage, 1);
      assert.deepEqual(dinner, original);
    }
  }
  const generic = meal("400 g pasta", "");
  assert.equal(resolvedMealIngredients(generic)[0].name, "pasta");
  assert.equal(mealReadiness(generic, [stock("pasta", "400 g")], TODAY).coverage, 1);
  const partialSnapshot = { ...generic, recipe: { title: generic.title } };
  assert.equal(resolvedMealIngredients(partialSnapshot)[0].name, "pasta");
  assert.equal(mealReadiness(partialSnapshot, [stock("pasta", "400 g")], TODAY).coverage, 1);
});

// Each identity is tested at every batch scale with the same amount, unit and date.
// Literal expectations catch identity drift instead of deriving the oracle from canonicalIngredient.
test("identity and batch scale independently agree across names, allocation, readiness, shopping and cooking", () => {
  for (const [requiredName, pantryName, matches, preparationMismatch = false] of [
    ["rice", "rice", true], ["rice, uncooked", "dry rice", true],
    ["rice, cooked", "cooked rice", true], ["rice", "cooked rice", false, true],
    ["cooked rice", "rice", false, true], ["rice vinegar", "rice", false],
    ["rice", "rice vinegar", false], ["rice flour", "rice", false],
    ["cooked rice vinegar", "cooked rice", false], ["eggplant", "egg", false],
    ["spring onion", "scallions", true], ["crème fraîche", "CREME FRAICHE", false],
    ["CRÈME FRAÎCHE", "cre\u0300me frai\u0302che", true], ["dried basil", "basil", false],
  ]) for (const batches of [0.5, 1, 2]) {
    const context = `${requiredName} / ${pantryName}, batches=${batches}`;
    const dinner = meal(requiredName, "200 g", batches);
    const pantry = [stock(pantryName, "300 g")];
    const before = structuredClone({ dinner, pantry });
    const required = 200 * batches;
    const covered = matches ? Math.min(300, required) : 0;
    const missing = required - covered;
    const names = availablePantryNames(pantry, TODAY);
    assert.deepEqual(names, [pantryName], context);
    assert.equal(recipePantryDetails(dinner.recipe, names).coverage, matches ? 1 : 0, context);
    const allocation = allocateMealStock(dinner, pantry, TODAY);
    assert.equal(allocation.coverage, covered / required, context);
    assert.equal(allocation.deductions.length, matches ? 1 : 0, context);
    const readiness = mealReadiness(dinner, pantry, TODAY);
    assert.equal(readiness.coverage, allocation.coverage, context);
    assert.deepEqual(counts(readiness), missing === 0 ? [1, 0, 0, 0] : covered ? [0, 1, 0, 0] : [0, 0, 1, 0], context);
    const shopping = buildShoppingList([dinner], pantry, TODAY);
    assert.equal(shopping.length, missing ? 1 : 0, context);
    if (missing) {
      assert.equal(shopping[0].measure, `${missing} g`, context);
      assert.equal(shopping[0].pantryMeasure, `${covered} g`, context);
      assert.equal(shopping[0].needsReview, preparationMismatch, context);
      assert.deepEqual(readiness.shopping[0].notes, shopping[0].notes, context);
      if (preparationMismatch) assert.match(shopping[0].preparationNote, /Review preparation; no automatic conversion/);
    }
    assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, allocation.deductions, context);
    const completed = completeMeal(kitchen(dinner, pantry), TODAY, true, NOW);
    assert.deepEqual(completed.pantry, allocation.pantry, context);
    assert.deepEqual({ dinner, pantry }, before, context);
  }
});

test("amount certainty is independent of batch scale and never upgrades name presence to quantified coverage", () => {
  for (const [measure, kind, quantified, review] of [
    ["300 g", "known", 300, false], [".3 kg", "known", 300, false],
    ["", "unknown", 0, true], ["some", "unknown", 0, true], ["to taste", "unknown", 0, true],
    ["about 500 g", "unknown", 0, true], ["1–2 cups", "unknown", 0, true],
    ["2 cans (400 g each)", "unknown", 0, true], ["1 bag", "unknown", 0, true], ["0 bags", "unknown", 0, true],
    ["1 cup", "known", 0, true], ["2 cans", "known", 0, true], ["2", "known", 0, true],
    ["0 g", "empty", 0, false], ["0 cups", "empty", 0, false], ["0 cans", "empty", 0, false], ["0", "empty", 0, false],
  ]) for (const batches of [0.5, 1, 2]) {
    const context = `${JSON.stringify(measure)}, batches=${batches}`;
    const dinner = meal("rice", "200 g", batches);
    const pantry = [stock("rice", measure, TODAY)];
    const required = 200 * batches;
    const covered = Math.min(required, quantified);
    assert.equal(pantryAmountDetails(measure).kind, kind, context);
    assert.equal(pantryStockEligibility(pantry[0], TODAY).eligible, kind !== "empty", context);
    assert.equal(recipePantryDetails(dinner.recipe, availablePantryNames(pantry, TODAY)).coverage, kind === "empty" ? 0 : 1, context);
    const allocation = allocateMealStock(dinner, pantry, TODAY);
    assert.equal(allocation.coverage, covered / required, context);
    assert.equal(allocation.useSoonCoverage, covered / required, context);
    assert.equal(allocation.deductions.length, covered ? 1 : 0, context);
    const readiness = mealReadiness(dinner, pantry, TODAY);
    assert.deepEqual(counts(readiness), covered === required ? [1, 0, 0, 0] : review ? [0, 0, 0, 1] : covered ? [0, 1, 0, 0] : [0, 0, 1, 0], context);
    assert.equal(readiness.coverage, allocation.coverage, context);
    const shopping = buildShoppingList([dinner], pantry, TODAY);
    if (covered < required) {
      assert.equal(shopping[0].measure, `${required - covered} g`, context);
      assert.equal(shopping[0].needsReview, review, context);
      assert.deepEqual(readiness.shopping[0].notes, shopping[0].notes, context);
      if (kind === "unknown") {
        assert.match(readiness.shopping[0].notes.join(" "), /rice: Pantry amount .*enter a measured amount/);
        assert.match(allocation.notes.join(" "), /enter a measured amount/);
      } else if (review) {
        assert.match(readiness.shopping[0].notes.join(" "), /cannot be compared.*Measure pantry stock in g/);
        assert.match(allocation.notes.join(" "), /no automatic conversion/);
      }
    } else assert.deepEqual(shopping, [], context);
    assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, allocation.deductions, context);
    assert.deepEqual(completeMeal(kitchen(dinner, pantry), TODAY, true, NOW).pantry, allocation.pantry, context);
  }
});

test("unit compatibility is symmetric and never converts packages, generic counts, mass or volume into one another", () => {
  for (const [required, available, coverage, missing, review] of [
    ["2 cans", "1 can", 0.5, "1 can", false], ["2 cans", "2 cans", 1, null, false],
    ["200 g", "1 can", 0, "200 g", true], ["1 can", "200 g", 0, "1 can", true],
    ["2", "2 cans", 0, "2", true], ["2 cans", "2", 0, "2 cans", true],
    ["2 cloves", "2", 0, "2 cloves", true], ["2 eggs", "2", 0, "2 eggs", true],
    ["1 jar", "1 bottle", 0, "1 jar", true], ["1 bunch", "1 bunch", 1, null, false],
    ["200 g", "1 cup", 0, "200 g", true], ["1 cup", "200 g", 0, "240 ml", true],
    ["1 cup", "120 ml", 0.5, "120 ml", false], ["200 g", ".2 kg", 1, null, false],
  ]) {
    const context = `${required} / ${available}`;
    const dinner = meal("rice", required);
    const pantry = [stock("rice", available)];
    assert.equal(recipePantryDetails(dinner.recipe, availablePantryNames(pantry, TODAY)).coverage, 1, context);
    const allocation = allocateMealStock(dinner, pantry, TODAY);
    const readiness = mealReadiness(dinner, pantry, TODAY);
    assert.equal(allocation.coverage, coverage, context);
    assert.equal(readiness.coverage, coverage, context);
    assert.deepEqual(counts(readiness), coverage === 1 ? [1, 0, 0, 0] : review ? [0, 0, 0, 1] : [0, 1, 0, 0], context);
    assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, allocation.deductions, context);
    const shopping = buildShoppingList([dinner], pantry, TODAY);
    if (missing) {
      assert.equal(shopping[0].measure, missing, context);
      assert.equal(shopping[0].needsReview, review, context);
    } else assert.deepEqual(shopping, [], context);
  }
});

test("inclusive dates and zero exclusion are independent of amount certainty and dinner scheduling", () => {
  for (const [date, useBy, inDate] of [
    [TODAY, undefined, true], [TODAY, "2030-01-09", false], [TODAY, TODAY, true], [TODAY, "2030-01-11", true],
    ["2030-01-12", "2030-01-11", false], ["2030-01-12", "2030-01-12", true],
    ["2030-01-08", "2030-01-09", false], ["2030-01-08", TODAY, true],
  ]) for (const [measure, empty, uncertain] of [["300 g", false, false], ["some", false, true], ["1 can", false, true], ["0 g", true, false], ["0 cups", true, false]]) {
    const context = `${measure}, dinner=${date}, useBy=${useBy}`;
    const dinner = meal("rice", "200 g", 1, date);
    const pantry = [stock("rice", measure, useBy)];
    const stockDate = date > TODAY ? date : TODAY;
    const eligible = inDate && !empty;
    const coverage = eligible && !uncertain ? 1 : 0;
    const review = eligible && uncertain;
    assert.equal(pantryStockEligibility(pantry[0], stockDate).eligible, eligible, context);
    assert.equal(recipePantryDetails(dinner.recipe, availablePantryNames(pantry, stockDate)).coverage, eligible ? 1 : 0, context);
    const allocation = allocateMealStock(dinner, pantry, TODAY);
    const readiness = mealReadiness(dinner, pantry, TODAY);
    assert.equal(allocation.coverage, coverage, context);
    assert.equal(allocation.deductions.length, coverage, context);
    assert.equal(readiness.coverage, coverage, context);
    assert.deepEqual(counts(readiness), coverage ? [1, 0, 0, 0] : review ? [0, 0, 0, 1] : [0, 0, 1, 0], context);
    const shopping = buildShoppingList([dinner], pantry, TODAY);
    if (!coverage) {
      assert.equal(shopping[0].measure, "200 g", context);
      assert.equal(shopping[0].needsReview, review, context);
      if (!eligible) {
        assert.match(shopping[0].notes.join(" "), /excluded/);
        assert.match(readiness.shopping[0].notes.join(" "), empty ? /zero/ : /past its entered use-by date/);
      }
    } else assert.deepEqual(shopping, [], context);
  }
});

test("future planning and cooking now use the same eligibility rules with their respective dates", () => {
  const dinner = meal("rice", "200 g", 1, "2030-01-12");
  const pantry = [stock("rice", "300 g", TODAY)];
  assert.deepEqual(availablePantryNames(pantry, TODAY), ["rice"]);
  assert.deepEqual(availablePantryNames(pantry, dinner.date), []);
  assert.equal(allocateMealStock(dinner, pantry, TODAY).coverage, 0);
  assert.deepEqual(counts(mealReadiness(dinner, pantry, TODAY)), [0, 0, 1, 0]);
  assert.equal(buildShoppingList([dinner], pantry, TODAY)[0].measure, "200 g");
  assert.equal(consumptionPreview(dinner, pantry, TODAY).deductions[0].after, "100 g");
  const completed = completeMeal(kitchen(dinner, pantry), dinner.date, true, NOW);
  assert.equal(completed.pantry[0].measure, "100 g");
  assert.deepEqual(undoMeal(completed, dinner.date).pantry, pantry);
});

test("unknown requirements cannot compare equal to unknown stock or consume any known units", () => {
  for (const required of ["", "some", "to taste"]) for (const available of ["", "some", "to taste", "1 can", "300 g"]) {
    const context = `${JSON.stringify(required)} / ${JSON.stringify(available)}`;
    const dinner = meal("rice", required, 2);
    const pantry = [stock("rice", available)];
    const allocation = allocateMealStock(dinner, pantry, TODAY);
    assert.equal(allocation.coverage, 0, context);
    assert.equal(allocation.useSoonCoverage, 0, context);
    assert.deepEqual(allocation.deductions, [], context);
    assert.deepEqual(allocation.pantry, pantry, context);
    assert.deepEqual(counts(mealReadiness(dinner, pantry, TODAY)), [0, 0, 0, 1], context);
    const shopping = buildShoppingList([dinner], pantry, TODAY);
    assert.equal(shopping[0].needsReview, true, context);
    assert.match(shopping[0].notes.join(" "), /required amount is not quantified; enter a measured dinner amount/);
    assert.deepEqual(consumptionPreview(dinner, pantry, TODAY).deductions, [], context);
    assert.deepEqual(completeMeal(kitchen(dinner, pantry), TODAY, true, NOW).pantry, pantry, context);
  }
});

test("only unresolved quantities need review; surplus uncertain stock does not obscure known full coverage", () => {
  for (const known of [0, 100, 200]) for (const uncertain of ["some", "1 cup", "2 cans"]) {
    const dinner = meal();
    const pantry = [stock("rice", `${known} g`, undefined, "known"), stock("rice", uncertain, undefined, "uncertain")];
    const readiness = mealReadiness(dinner, pantry, TODAY);
    assert.equal(readiness.coverage, known / 200);
    assert.deepEqual(counts(readiness), known === 200 ? [1, 0, 0, 0] : [0, 0, 0, 1]);
    assert.equal(readiness.shopping.length, known === 200 ? 0 : 1);
    if (known < 200) {
      assert.equal(readiness.shopping[0].measure, `${200 - known} g`);
      assert.equal(readiness.shopping[0].needsReview, true);
      assert.match(readiness.shopping[0].notes.join(" "), /enter a measured amount|Measure pantry stock/);
    }
    const allocation = allocateMealStock(dinner, pantry, TODAY);
    assert.ok(allocation.deductions.every((deduction) => deduction.pantryId === "known"));
    assert.equal(allocation.pantry[1].measure, uncertain);
  }
});

test("stock batches pool only exact compatible identities, consume dated stock first and cannot be reused by later dinners", () => {
  const first = meal("rice", "200 g", 2);
  const second = { ...meal("rice", "200 g", 1, "2030-01-11"), id: "later" };
  const pantry = [
    stock("rice", "1000 g", "2030-01-09", "expired"), stock("rice (raw)", "200 g", "2030-01-12", "late"),
    stock("cooked rice", "1000 g", undefined, "cooked"), stock("rice", "some", undefined, "unknown"),
    stock("rice", "1 cup", undefined, "cups"), stock("dry rice", "100 g", TODAY, "early"),
    stock("rice", "200 g", undefined, "undated"), stock("rice vinegar", "1000 g", undefined, "compound"),
  ];
  const before = structuredClone({ first, second, pantry });
  const result = allocateStockForMeals([second, first], [...pantry, pantry[5]], TODAY);
  assert.deepEqual(result.allocations[0].deductions.map((item) => item.pantryId), ["early", "late", "undated"]);
  assert.equal(result.allocations[0].coverage, 1);
  assert.equal(result.allocations[0].useSoonCoverage, 0.75);
  assert.equal(result.allocations[1].coverage, 0.5);
  assert.deepEqual(result.allocations[1].deductions.map((item) => item.pantryId), ["undated"]);
  const remaining = result.allocations[0].pantry;
  assert.deepEqual(counts(mealReadiness(second, remaining, TODAY)), [0, 0, 0, 1]);
  const shopping = buildShoppingList([second, first], [...pantry, pantry[5]], TODAY);
  assert.equal(shopping.length, 1);
  assert.equal(shopping[0].requiredMeasure, "600 g");
  assert.equal(shopping[0].pantryMeasure, "500 g");
  assert.equal(shopping[0].measure, "100 g");
  assert.equal(shopping[0].needsReview, true);
  assert.match(shopping[0].notes.join(" "), /enter a measured amount/);
  assert.match(shopping[0].notes.join(" "), /cannot be compared/);
  assert.deepEqual(availablePantryNames(result.pantry, second.date), ["cooked rice", "rice", "rice vinegar"]);
  assert.deepEqual(consumptionPreview(first, pantry, TODAY).deductions, result.allocations[0].deductions);
  assert.deepEqual(completeMeal(kitchen(first, pantry), TODAY, true, NOW).pantry, remaining);
  assert.deepEqual({ first, second, pantry }, before);
});

test("unknown or incompatible amounts on unrelated identities cannot create coverage or review matches", () => {
  for (const [requiredName, pantryName] of [["rice", "rice vinegar"], ["rice vinegar", "rice"], ["rice flour", "rice"], ["eggplant", "egg"], ["crème fraîche", "creme fraiche"]]) {
    for (const amount of ["", "some", "1 cup", "2 cans"]) {
      const context = `${requiredName} / ${pantryName}: ${amount}`;
      const dinner = meal(requiredName);
      const pantry = [stock(pantryName, amount)];
      assert.equal(recipePantryDetails(dinner.recipe, availablePantryNames(pantry, TODAY)).coverage, 0, context);
      assert.deepEqual(allocateMealStock(dinner, pantry, TODAY).deductions, [], context);
      const readiness = mealReadiness(dinner, pantry, TODAY);
      assert.equal(readiness.coverage, 0, context);
      assert.deepEqual(counts(readiness), [0, 0, 1, 0], context);
      assert.equal(readiness.shopping[0].needsReview, false, context);
      assert.equal(readiness.shopping[0].measure, "200 g", context);
      assert.doesNotMatch(readiness.shopping[0].notes.join(" "), /Pantry amount|cannot be compared/);
    }
  }
});

test("zero and past-dated alternate preparations do not create spurious preparation review", () => {
  for (const [requiredName, pantryName] of [["rice", "cooked rice"], ["cooked rice", "rice"]]) {
    for (const [amount, useBy] of [["0 g", undefined], ["0 cups", TODAY], ["300 g", "2030-01-09"], ["some", "2030-01-09"]]) {
      const dinner = meal(requiredName);
      const pantry = [stock(pantryName, amount, useBy)];
      assert.deepEqual(availablePantryNames(pantry, TODAY), []);
      const readiness = mealReadiness(dinner, pantry, TODAY);
      assert.deepEqual(counts(readiness), [0, 0, 1, 0]);
      assert.equal(readiness.shopping[0].needsReview, false);
      assert.equal(readiness.shopping[0].preparationNote, undefined);
      assert.deepEqual(allocateMealStock(dinner, pantry, TODAY).deductions, []);
      assert.doesNotMatch(consumptionPreview(dinner, pantry, TODAY).notes.join(" "), /Review preparation/);
    }
  }
});

test("review explanations stay attached to the correct ingredient and never leak derived fields into saved state", () => {
  const dinner = meal();
  dinner.recipe.ingredients.push({ name: "salt", measure: "10 g" }, { name: "milk", measure: "100 ml" });
  dinner.planningIngredients = structuredClone(dinner.recipe.ingredients);
  const pantry = [stock("rice", "some", undefined, "rice"), stock("salt", "1 pinch", undefined, "salt"), stock("milk", "100 ml", undefined, "milk")];
  const state = kitchen(dinner, pantry);
  const before = structuredClone(state);
  const readiness = mealReadiness(dinner, pantry, TODAY);
  assert.deepEqual(counts(readiness), [1, 0, 0, 2]);
  const rice = readiness.shopping.find((item) => item.name === "rice");
  const salt = readiness.shopping.find((item) => item.name === "salt");
  assert.match(rice.notes.join(" "), /rice: Pantry amount “some”/);
  assert.doesNotMatch(rice.notes.join(" "), /pinch/);
  assert.match(salt.notes.join(" "), /salt: pantry amount “1 pinch”.*Measure pantry stock in g/);
  assert.doesNotMatch(salt.notes.join(" "), /some/);
  assert.deepEqual(state, before);
  const completed = completeMeal(state, TODAY, true, NOW);
  assert.deepEqual(Object.keys(completed).sort(), Object.keys(state).sort());
  assert.equal(completed.schemaVersion, 2);
  assert.ok(completed.pantry.every((item) => Object.keys(item).sort().join() === "id,measure,name"));
  assert.deepEqual(completed.pantry.slice(0, 2), pantry.slice(0, 2));
  assert.deepEqual(undoMeal(completed, TODAY).pantry, pantry);
});
