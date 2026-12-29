import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "everyday-recipes" });
after(() => loader.dispose());
const { createEverydayRecipes } = await loader.import("app/lib/everyday-recipes.ts");
const { validateRecipeSnapshot } = await loader.import("app/lib/kitchen-validation.ts");
const { recipeCompleteness } = await loader.import("app/lib/recipe-browser.ts");
const { buildShoppingList, canonicalIngredient, mealReadiness, resolvedMealIngredients } = await loader.import("app/lib/quantities.ts");
const { parsePantryInput, pantryInputStock } = await loader.import("app/lib/pantry-input.ts");
const { createPlannedMeal } = await loader.import("app/lib/kitchen-state.ts");
const { stepTimerSeconds } = await loader.import("app/lib/cooking-session.ts");
const { everydayDirections, EVERYDAY_RECIPES } = await loader.import("app/lib/everyday-collection.ts");
const { DEMO_SOURCE } = await loader.import("app/lib/demo-recipes.ts");
const { LEGACY_EVERYDAY_DIRECTIONS } = await loader.import("app/lib/everyday-legacy-directions.ts");
const { findPantryDinners } = await loader.import("app/lib/pantry-dinner.ts");
const { normalizeConstraints } = await loader.import("app/lib/recipe-constraints.ts");
const common = {
  source: { name: "Original recipe test source", url: "https://example.test/source", licenseId: "MIT" },
  sourceUrl: "https://example.test/everyday-recipes",
};
const recipes = createEverydayRecipes(common);
const today = "2026-11-15";
const pantry = names => names.map((name, index) => ({ id: `stock-${index}`, name, measure: "" }));

test("everyday dinners can be saved and portioned with complete numeric ingredient amounts", () => {
  assert.equal(recipes.length, 8);
  assert.equal(new Set(recipes.map(recipe => recipe.id)).size, recipes.length);
  for (const recipe of recipes) {
    assert.doesNotThrow(() => validateRecipeSnapshot(recipe), recipe.title);
    assert.equal(recipe.servings, 2, recipe.title);
    assert.deepEqual(recipeCompleteness(recipe), { knownServings: true, amountReviewCount: 0 }, recipe.title);
    assert.ok(recipe.instructions.length >= 4, recipe.title);
  }
});

test("pasting each Everyday dinner's amounts before the food names covers its entire shopping list", () => {
  for (const recipe of recipes) {
    const text = recipe.ingredients.map(({ name, measure }) => `${measure} ${name}`).join("\n");
    const stock = parsePantryInput(text).map((row, index) => pantryInputStock(row, `batch-${index}`));
    const dinner = createPlannedMeal(today, recipe);
    assert.equal(stock.length, recipe.ingredients.length, recipe.title);
    assert.deepEqual(buildShoppingList([dinner], stock, today), [], recipe.title);
    assert.equal(mealReadiness(dinner, stock, today).coveredCount, recipe.ingredients.length, recipe.title);
  }
});

test("either Parmesan name finds both pasta dinners and reserves the same stock once", () => {
  const expected = ["everyday-creamy-mushroom-pasta", "everyday-garlic-tomato-pasta"];
  const dates = ["2026-11-16", "2026-11-17"];
  for (const name of ["Parmesan", "Parmesan cheese"]) {
    const stock = [{ id: "block", name, measure: "30 g" }];
    const { matches } = findPantryDinners(recipes, [name], stock, dates[0]);
    assert.deepEqual(matches.map(({ recipe }) => recipe.id).sort(), expected);
    const dinners = matches.map(({ recipe }, i) => createPlannedMeal(dates[i], recipe));
    const cheese = buildShoppingList(dinners, stock, dates[0]).filter(item => item.name === "Parmesan cheese");
    assert.deepEqual(cheese.map(item => [item.requiredMeasure, item.pantryMeasure, item.measure]), [["60 g", "30 g", "30 g"]]);
  }
});

test("all eight Everyday methods work at two and four servings with the same checking times", () => {
  for (const original of EVERYDAY_RECIPES) {
    const recipe = { ...original, id: `${DEMO_SOURCE.id}:${original.id}` };
    const prior = { ...recipe, instructions: [...LEGACY_EVERYDAY_DIRECTIONS[original.id]] };
    const snapshot = structuredClone(prior);
    const revised = everydayDirections(prior, prior.instructions);
    assert.equal(everydayDirections(recipe), recipe.instructions);
    assert.deepEqual(revised, recipe.instructions);
    assert.deepEqual(revised.map(stepTimerSeconds), prior.instructions.map(stepTimerSeconds));
    assert.doesNotMatch(revised.join(" "), /between two (plates|bowls)|four shallow wells|give 150 g|reserve (100|150) ml|1 tablespoon of the/i);
    assert.deepEqual(prior, snapshot);

    for (const servings of [2, 4]) {
      const meal = { ...createPlannedMeal(today, prior), servings };
      const ingredients = resolvedMealIngredients(meal);
      if (original.id === "everyday-tomato-eggs-toast") {
        assert.equal(ingredients.find(item => item.name === "eggs").measure, String(servings * 2));
        assert.match(revised[2], /one shallow well per egg/);
      }
      if (original.id === "everyday-tuna-tomato-pasta") {
        assert.equal(ingredients.find(item => item.name.startsWith("canned tuna")).measure, `${servings * 75} g`);
        assert.match(revised[0], /drained amount in the ingredient list/);
      }
    }
    if (original.title.includes("Pasta")) assert.match(revised.join(" "), /a tablespoon at a time/);
  }
});

test("only an exact known Everyday recipe and matching full saved method get revised steps", () => {
  const original = EVERYDAY_RECIPES.find(recipe => recipe.id === "everyday-tomato-eggs-toast");
  const prior = { ...original, id: `${DEMO_SOURCE.id}:${original.id}`, source: { ...original.source, url: DEMO_SOURCE.url },
    instructions: [...LEGACY_EVERYDAY_DIRECTIONS[original.id]] };
  assert.match(prior.instructions[2], /four shallow wells/);
  assert.deepEqual(everydayDirections(prior, prior.instructions), original.instructions);
  for (const different of [
    { ...prior, id: `other:${original.id}` },
    { ...prior, source: { ...prior.source, licenseId: "unknown" } },
    { ...prior, sourceUrl: "https://example.test/other" },
    { ...prior, servings: 4 },
    { ...prior, ingredients: prior.ingredients.slice(1) },
    { ...prior, instructions: prior.instructions.map((step, index) => index ? step : `${step} Stir once.`) },
  ]) assert.equal(everydayDirections(different), undefined);
  assert.equal(everydayDirections(prior, prior.instructions.slice(0, -1)), undefined);
  assert.equal(everydayDirections(prior, [...prior.instructions].reverse()), undefined);
  assert.equal(everydayDirections(prior, prior.instructions.map(step => step.replace("four", "three"))), undefined);
});

test("an existing four-serving mushroom pasta cook gets the batch decision before melting butter", () => {
  const original = EVERYDAY_RECIPES.find(recipe => recipe.id === "everyday-creamy-mushroom-pasta");
  const instructions = [...original.instructions];
  instructions[2] = "While the pasta cooks, heat a wide frying pan over medium-high heat. Melt the butter and spread the mushrooms in a single layer. If they won't fit, cook them in batches, using some of the butter for each batch. Stir occasionally until their liquid has evaporated and the edges are golden. Return all the mushrooms to the pan.";
  const prior = { ...original, id: `${DEMO_SOURCE.id}:${original.id}`, instructions };
  const meal = { ...createPlannedMeal(today, prior), servings: 4 };
  const amounts = resolvedMealIngredients(meal);
  assert.equal(amounts.find(item => item.name === "mushrooms").measure, "500 g");
  assert.equal(amounts.find(item => item.name === "butter").measure, "40 g");
  assert.match(everydayDirections(meal.recipe, instructions)[2], /divide the mushrooms and butter into batches.*melt its share/i);
  assert.equal(meal.recipe.instructions[2], instructions[2]);
});

test("fresh rice, pasta, chicken, eggs and potatoes lead to concrete everyday dinners", () => {
  const cases = [
    [["pasta", "mushrooms"], "everyday-creamy-mushroom-pasta"],
    [["chicken breast", "potatoes"], "everyday-chicken-potato-tray-bake"],
    [["chicken breast", "rice"], "everyday-chicken-pepper-rice"],
    [["rice", "eggs"], "everyday-egg-fried-rice"],
    [["potatoes", "eggs"], "everyday-potato-onion-frittata"],
    [["pasta", "canned tuna, drained"], "everyday-tuna-tomato-pasta"],
    [["eggs", "bread"], "everyday-tomato-eggs-toast"],
  ];
  for (const [names, expected] of cases) {
    const result = findPantryDinners(recipes, names.map(canonicalIngredient), pantry(names), today);
    assert.ok(result.matches.some(match => match.recipe.id === expected), `${names.join(" + ")} should find ${expected}`);
  }
  assert.equal(findPantryDinners(recipes, ["cooked rice"], pantry(["cooked rice"]), today).matches.length, 0,
    "the collection must not silently treat cooked rice as the uncooked rice its methods require");
});

test("everyday suggestions retain ingredient exclusions instead of treating familiar meals as universally suitable", () => {
  const stock = pantry(["pasta", "eggs", "rice"]);
  const withoutDairy = findPantryDinners(recipes, ["pasta"], stock, today, {}, normalizeConstraints({ allergies: ["milk"] }));
  assert.ok(!withoutDairy.matches.some(match => match.recipe.id === "everyday-creamy-mushroom-pasta"));
  const withoutSoy = findPantryDinners(recipes, ["rice"], stock, today, {}, normalizeConstraints({ allergies: ["soy"] }));
  assert.ok(!withoutSoy.matches.some(match => match.recipe.id === "everyday-egg-fried-rice"));
  const withoutFish = findPantryDinners(recipes, ["pasta"], stock, today, {}, normalizeConstraints({ allergies: ["fish"] }));
  assert.ok(!withoutFish.matches.some(match => match.recipe.id === "everyday-tuna-tomato-pasta"));
});

test("original recipe notes disclose the absence of cooking trials and preserve supplied attribution", () => {
  const original = structuredClone(common);
  for (const recipe of recipes) {
    assert.deepEqual(recipe.source, common.source);
    assert.equal(recipe.sourceUrl, common.sourceUrl);
    assert.match(recipe.sourceNotes[0], /^About this dish: .+/);
    assert.ok(recipe.sourceNotes.some(note => /Not kitchen-tested; total time has not been measured/.test(note)), recipe.title);
  }
  assert.deepEqual(common, original);
});

test("chicken and egg methods include explicit doneness checks with primary-source temperature guidance", () => {
  for (const recipe of recipes) {
    const names = recipe.ingredients.map(ingredient => canonicalIngredient(ingredient.name));
    if (!names.includes("chicken breast") && !names.includes("egg")) continue;
    const method = recipe.instructions.join(" ");
    assert.ok(recipe.sourceNotes.some(note => note.includes("https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures")), recipe.title);
    if (names.includes("chicken breast")) assert.match(method, /74°C \(165°F\).*food thermometer/, recipe.title);
    if (names.includes("egg")) assert.match(method, /71°C \(160°F\)|both the egg whites and yolks are firm/, recipe.title);
  }
});
