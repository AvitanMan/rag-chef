import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "bean-preparation" });
after(() => sources.dispose());
const { allocateMealStock, buildShoppingList, completeMeal, createPantryIngredientSelector, mealReadiness, undoMeal } =
  await sources.import("app/lib/quantities.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const { recipePantryDetails } = await sources.import("app/lib/recipe-browser.ts");
const { pantryRecipeFit } = await sources.import("app/lib/pantry-recipe-fit.ts");
const today = "2030-01-07", tomorrow = "2030-01-08";
const stock = (name, measure, id = name, extra = {}) => ({ id, name, measure, ...extra });
const dinner = (name, measure, date = today) => createPlannedMeal(date, {
  id: "test:beans", title: "Bean dinner", tags: [], instructions: [], ingredients: [{ name, measure }],
});

test("cans can supply drained and rinsed beans while keeping the original stock and recipe labels", () => {
  for (const [stockName, requiredName] of [
    ["canned black beans", "black beans, drained"], ["black beans", "black beans, rinsed"],
    ["canned red kidney beans", "red kidney beans, drained"], ["white beans, with liquid", "canned white beans, drained"],
    ["canned chickpeas", "chickpeas, rinsed and drained"],
    ["undrained white beans", "rinsed white beans"],
  ]) {
    const meal = dinner(requiredName, "1 can");
    const pantry = [stock(stockName, "2 cans", "opened", { useBy: tomorrow, location: "fridge" })];
    assert.deepEqual(createPantryIngredientSelector(pantry)([requiredName]), pantry);
    assert.deepEqual(buildShoppingList([meal], pantry, today), []);
    const allocation = allocateMealStock(meal, pantry, today);
    assert.equal(allocation.coverage, 1);
    assert.equal(allocation.useSoonCoverage, 1);
    assert.deepEqual(allocation.deductions, [{ pantryId: "opened", name: stockName, before: "2 cans", after: "1 can",
      useBy: tomorrow, location: "fridge" }]);
    const state = { pantry, meals: { [today]: meal } };
    const cooked = completeMeal(state, today, true, today + "T12:00:00Z");
    assert.equal(cooked.meals[today].recipe.ingredients[0].name, requiredName);
    assert.deepEqual(cooked.pantry, allocation.pantry);
    assert.deepEqual(undoMeal(cooked, today).pantry, pantry);
  }
});

test("can-count preparations preserve variety, liquid, and the basis of a measured amount", () => {
  for (const [need, needAmount, have, haveAmount] of [
    ["black beans, drained", "1 can", "canned kidney beans", "1 can"],
    ["black beans, drained", "1 can", "dry black beans", "1 can"],
    ["black beans, drained", "1 can", "refried black beans", "1 can"],
    ["black beans, with liquid", "1 can", "black beans, drained", "1 can"],
    ["canned white beans, undrained", "1 can", "canned white beans, rinsed", "1 can"],
    ["black beans", "1 can", "dried black beans", "1 can"],
    ["canned chickpeas, drained", "400 g", "canned chickpeas", "400 g"],
    ["canned white beans, drained", "400 g", "canned white beans", "1 can"],
    ["black beans, rinsed", "1 can", "canned black beans", "1 jar"],
    ["black beans, rinsed", "1 can", "canned black beans", ""],
  ]) {
    const meal = dinner(need, needAmount), pantry = [stock(have, haveAmount)];
    const allocation = allocateMealStock(meal, pantry, today);
    assert.equal(allocation.coverage, 0, `${have} → ${need}`);
    assert.deepEqual(allocation.deductions, []);
    assert.equal(buildShoppingList([meal], pantry, today).length, 1);
  }
  assert.equal(mealReadiness(dinner("canned chickpeas, drained", "400 g"),
    [stock("canned chickpeas, drained", "400 g")], today).coverage, 1);
});

test("weekly allocation spends cans once and preserves the only liquid-bearing can when an opened batch fits", () => {
  const drained = dinner("black beans, drained", "1 can");
  const intact = dinner("black beans, with liquid", "1 can", tomorrow);
  const pantry = [stock("canned black beans", "1 can", "sealed", { useBy: tomorrow }),
    stock("black beans, rinsed", "1 can", "opened"), stock("canned black beans", "5 cans", "old", { useBy: "2030-01-06" })];
  assert.equal(allocateMealStock(drained, pantry, today).deductions[0].pantryId, "opened");
  assert.deepEqual(buildShoppingList([intact, drained], pantry, today), []);
  const [short] = buildShoppingList([drained, intact], pantry.slice(0, 1), today);
  assert.equal(short.name, "black beans, with liquid");
  assert.equal(short.measure, "1 can");
  assert.deepEqual(short.mealDates, [tomorrow]);
});

test("recipe discovery and freezer suggestions preserve the bean preparation and the stock's can measure", () => {
  for (const [need, needAmount, have, haveAmount, matches] of [
    ["black beans, drained", "1 can", "black beans", "2 cans", true],
    ["black beans, rinsed", "1 can", "canned black beans", "", true],
    ["black beans, rinsed", "1 can", "black beans", "200 g", false],
    ["black beans, drained", "1 can", "dried black beans", "1 can", false],
    ["black beans", "1 can", "dry black beans", "100 g", false],
    ["dried black beans", "200 g", "black beans", "1 can", false],
    ["black beans, with liquid", "1 can", "black beans, rinsed", "1 can", false],
    ["canned chickpeas, drained", "400 g", "canned chickpeas", "400 g", false],
  ]) {
    const source = dinner(need, needAmount).recipe, pantry = [stock(have, haveAmount)];
    const expected = matches ? [need] : [];
    assert.deepEqual(recipePantryDetails(source, pantry).matched, expected, `${have} → ${need}`);
    assert.deepEqual(pantryRecipeFit(source, pantry).matchedFood, expected);
    assert.deepEqual(pantryRecipeFit(source, [], pantry).inFreezer, expected);
  }
  const source = { ingredients: [{ name: "dry black beans", measure: "200 g" }, { name: "black beans", measure: "1 can" }] };
  const fit = pantryRecipeFit(source, [stock("black beans", "1 can")]);
  assert.deepEqual(fit.matched, ["black beans"]);
  assert.deepEqual(fit.missing, ["dry black beans"]);
  assert.equal(fit.coverage, 0.5);
});
