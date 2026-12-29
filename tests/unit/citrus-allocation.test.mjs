import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "citrus-allocation" });
after(() => sources.dispose());
const { allocateMealStock, allocateStockForMeals, buildShoppingList, canonicalIngredient, citrusPreparation,
  completeMeal, createPantryIngredientSelector, mealReadiness, undoMeal, undoMealProblem } = await sources.import("app/lib/quantities.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const today = "2030-01-07";
const tomorrow = "2030-01-08";
const batch = (id, name, measure, extra = {}) => ({ id, name, measure, ...extra });
const lemons = (measure, extra) => [batch("fruit", "lemons", measure, extra)];
const juice = ["lemon juice", "2 tbsp"];
const zest = ["grated lemon zest", "2 tsp"];

function dinner(lines, date = today) {
  return createPlannedMeal(date, { id: "test:dinner", title: "Dinner", tags: [], instructions: [],
    ingredients: lines.map(([name, measure]) => ({ name, measure })) });
}

function decide(meal, pantry, count) {
  const [{ fruit, basis }] = allocateMealStock(meal, pantry, today).citrusReviews;
  return { ...meal, citrusChoices: [{ fruit, basis, count }] };
}

test("only direct preparations connect whole citrus to its own juice or zest", () => {
  for (const fruit of ["lemon", "lime", "orange"]) {
    const pantry = [batch(fruit, fruit + "s", "2")];
    assert.equal(canonicalIngredient(fruit + "s"), fruit);
    for (const [name, part] of [[fruit + " juice", "juice"], ["freshly squeezed " + fruit + " juice", "juice"],
      ["finely-grated " + fruit + " zest", "zest"], ["Juice of ½ " + fruit, "juice"], [fruit + ", zested", "zest"]]) {
      assert.equal(citrusPreparation(name)?.fruit, fruit);
      assert.equal(citrusPreparation(name)?.part, part);
      assert.deepEqual(createPantryIngredientSelector(pantry)([name]), pantry);
    }
    const whole = dinner([[fruit, "1"]]);
    assert.equal(mealReadiness(whole, [batch("juice", fruit + " juice", "30 ml")], today).missingCount, 1);
  }
  for (const name of ["lemonade", "lime leaves", "lemon extract", "juice of 1 lime or lemon", "lemon juice or vinegar",
    "orange juice concentrate", "lemon pepper", "candied lemon zest"]) assert.equal(citrusPreparation(name), null, name);
});

test("measured juice requires a cook's confirmation, exact prepared stock goes first, and buying remains an option", () => {
  const meal = dinner([juice]);
  const pantry = [...lemons("2"), batch("bottled", "lemon juice", "1 tbsp")];
  const ready = mealReadiness(meal, pantry, today);
  assert.equal(ready.reviewCount, 1);
  assert.equal(ready.coverage, 0.5);
  assert.equal(ready.shopping[0].measure, "15 ml");
  assert.equal(ready.shopping[0].citrusReview.status, "check");
  assert.deepEqual(ready.citrusReviews[0].lines, [{ name: "lemon juice", required: "2 tbsp", remaining: "15 ml", ingredientIndexes: [0] }]);
  const use = decide(meal, pantry, 1);
  assert.deepEqual(buildShoppingList([use], pantry, today), []);
  assert.deepEqual(allocateMealStock(use, pantry, today).deductions.map(d => [d.name, d.before, d.after]),
    [["lemon juice", "1 tbsp", "0 ml"], ["lemons", "2", "1"]]);
  assert.equal(allocateMealStock({ ...use, batches: 2 }, pantry, today).citrusReviews[0].status, "check");
  assert.equal(allocateMealStock(use, lemons("2"), today).citrusReviews[0].status, "check");
  assert.equal(allocateMealStock(use, [batch("bottled", "lemon juice", "1 tbsp")], today).citrusReviews[0].status, "check");
  const purchase = buildShoppingList([decide(meal, pantry, null)], pantry, today);
  assert.equal(purchase[0].measure, "15 ml");
  assert.equal(purchase[0].needsReview, false);
  assert.equal(purchase[0].sources[0].citrusReview.status, "buy");
});

test("source fruit counts scale in older saved meals while alternatives and volumetric overrides require review", () => {
  for (const [name, measure, count] of [["Juice of ½ lemon", "", 0.5], ["Zest of 1 lemon", "", 1], ["lemon, juiced", "1", 1]]) {
    const meal = dinner([[name, measure]]);
    delete meal.planningIngredients;
    meal.batches = 2;
    const p = lemons("4");
    const allocation = allocateMealStock(meal, p, today);
    assert.equal(allocation.citrusReviews[0].status, "automatic");
    assert.equal(allocation.citrusReviews[0].count, 2 * count);
    assert.deepEqual(buildShoppingList([meal], p, today), []);
    const changed = { ...meal, ingredientOverrides: { 0: "2 tbsp" } };
    const review = mealReadiness(changed, p, today);
    assert.equal(review.reviewCount, 1);
    assert.equal(review.shopping[0].measure, "30 ml");
  }
  const limes = [batch("a", "limes", "1")];
  const needsTwo = dinner([["Juice of 2 limes", ""]]);
  const [shortage] = buildShoppingList([needsTwo], limes, today);
  assert.deepEqual([shortage.name, shortage.measure], ["lime", "1"]);
  assert.deepEqual(buildShoppingList([needsTwo], [...limes, batch("b", shortage.name, shortage.measure)], today), []);
  for (const pantry of [lemons("0"), lemons("1", { useBy: "2030-01-06" }), limes]) {
    assert.equal(allocateMealStock(dinner([juice]), pantry, today).citrusReviews.length, 0);
  }
});

test("one fruit covers both preparations for one dinner, never two juice dinners", () => {
  const pantry = lemons("1", { useBy: tomorrow, location: "fridge" });
  const meal = decide(dinner([juice, zest]), pantry, 1);
  const later = dinner([juice], tomorrow);
  const allocation = allocateStockForMeals([later, meal], pantry, today);
  assert.equal(allocation.allocations[0].citrusReviews[0].lines.length, 2);
  assert.deepEqual(allocation.allocations[0].deductions, [{ pantryId: "fruit", name: "lemons", before: "1", after: "0",
    useBy: tomorrow, location: "fridge" }]);
  assert.equal(allocation.allocations[0].useSoonCoverage, 1);
  assert.deepEqual(allocation.allocations[1].citrusReviews, []);
  const [stillToBuy] = buildShoppingList([meal, later], pantry, today);
  assert.equal(stillToBuy.measure, "30 ml");
  assert.deepEqual(stillToBuy.mealDates, [tomorrow]);
  assert.equal(stillToBuy.needsReview, false);
  const state = { meals: { [today]: meal, [tomorrow]: later }, pantry };
  const now = new Date(`${today}T12:00:00`).toISOString();
  assert.deepEqual(completeMeal(state, today, false, now).pantry, pantry);
  const cooked = completeMeal(state, today, true, now);
  assert.deepEqual(cooked.pantry, allocation.pantry);
  assert.deepEqual(undoMeal(cooked, today).pantry, pantry);
});

test("zesting keeps the fruit available for juice and both cooking receipts undo in order", () => {
  const p = lemons("1");
  const first = dinner([["Zest of 1 lemon", ""]]);
  const second = dinner([["Juice of 1 lemon", ""]], tomorrow);
  const state = { pantry: p, meals: { [today]: first, [tomorrow]: second } };
  const zested = completeMeal(state, today, true, today + "T12:00:00Z");
  assert.deepEqual(zested.pantry, lemons("1", { zestedCount: 1 }));
  assert.equal(mealReadiness(first, zested.pantry, today).coverage, 0);
  assert.equal(mealReadiness(dinner([["lemon", "1"]]), zested.pantry, today).coverage, 0);
  assert.equal(mealReadiness(second, zested.pantry, today).coverage, 1);
  const juiced = completeMeal(zested, tomorrow, true, tomorrow + "T12:00:00Z");
  assert.deepEqual(juiced.pantry, lemons("0"));
  assert.match(undoMealProblem(juiced, today), /Undo .* first/);
  assert.deepEqual(undoMeal(juiced, today), juiced);
  const restored = undoMeal(juiced, tomorrow);
  assert.deepEqual(restored.pantry, zested.pantry);
  assert.deepEqual(undoMeal(restored, today).pantry, p);
});

test("loose fruit can clear one dinner with zero measured coverage and keeps its original unknown quantity", () => {
  for (const line of [juice, zest]) {
    const p = lemons("some", { useBy: tomorrow });
    const first = decide(dinner([line]), p, 0.5), later = dinner([line], tomorrow);
    const allocation = allocateStockForMeals([later, first], p, today);
    assert.equal(allocation.allocations[0].coverage, 0);
    assert.equal(allocation.allocations[0].useSoonCoverage, 0);
    assert.equal(allocation.allocations[0].deductions[0].fruitUsed, 0.5);
    assert.equal(allocation.allocations[1].citrusReviews[0].status, "check");
    assert.deepEqual(buildShoppingList([first, later], p, today)[0].mealDates, [tomorrow]);
    const state = { pantry: p, meals: { [today]: first, [tomorrow]: later } };
    const cooked = completeMeal(state, today, true, today + "T12:00:00Z");
    assert.equal(cooked.pantry[0].measure, "some");
    assert.equal(cooked.pantry[0].zestedCount ?? 0, line === zest ? 0.5 : 0);
    assert.deepEqual(undoMeal(cooked, today).pantry, p);
  }
});

test("a definite purchase and a pending preparation get separate weekly amounts, sources and Bought keys", () => {
  const pantry = lemons("1");
  const pending = dinner([juice]);
  const buy = decide(dinner([juice], tomorrow), pantry, null);
  const rows = buildShoppingList([pending, buy], pantry, today);
  assert.equal(rows.length, 2);
  const checked = rows.find(row => row.needsReview);
  const definite = rows.find(row => !row.needsReview);
  assert.notEqual(checked.key, definite.key);
  assert.deepEqual([checked.measure, checked.mealDates, checked.sources[0].citrusReview.status], ["30 ml", [today], "check"]);
  assert.deepEqual([definite.measure, definite.mealDates, definite.sources[0].citrusReview.status], ["30 ml", [tomorrow], "buy"]);
  const after = buildShoppingList([decide(pending, pantry, 1), buy], pantry, today);
  assert.deepEqual(after.map(row => [row.key, row.measure, row.mealDates]), [[definite.key, "30 ml", [tomorrow]]]);
  assert.equal(after[0].sources[0].citrusReview.availableCount, 0);
});

test("weighed whole fruit prompts a count check without inventing a count or juice yield", () => {
  const meal = dinner([juice]);
  const p = lemons("500 g");
  const review = mealReadiness(meal, p, today);
  assert.equal(review.coverage, 0);
  assert.equal(review.reviewCount, 1);
  assert.equal(review.citrusReviews[0].stockMeasureToReview, "500 g");
  assert.equal(review.citrusReviews[0].hasUncounted, false);
  assert.equal(allocateMealStock(decide(meal, p, 1), p, today).citrusReviews[0].status, "check");
});

test("shopping buys one whole fruit for a dinner's counted juice and zest, plus any separately required whole fruit", () => {
  const joint = dinner([["Juice of 1 lemon", ""], ["Zest of 1 lemon", ""], ["lemon", "1"]]);
  const later = dinner([["lemon, juiced", "1"]], tomorrow);
  for (const [p, missing] of [[[], "3"], [lemons("0.5"), "2.5"], [lemons("1"), "2"]]) {
    const rows = buildShoppingList([joint, later], p, today);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].name, rows[0].measure, rows[0].mealDates], ["lemon", missing, [today, tomorrow]]);
    assert.deepEqual(rows[0].sources[0].ingredientIndexes, p[0]?.measure === "1" ? [0, 1] : [0, 1, 2]);
    assert.deepEqual(buildShoppingList([joint, later], [...p, batch("bought", "lemons", missing)], today), []);
  }
  const partsOnly = dinner([["Juice of 1 lemon", ""], ["Zest of 1 lemon", ""]]);
  const [partial] = buildShoppingList([partsOnly], lemons("0.5"), today);
  assert.deepEqual([partial.name, partial.measure], ["lemon", "0.5"]);
  const p = lemons("1", { zestedCount: 1 });
  const [needPeel] = buildShoppingList([partsOnly], p, today);
  assert.deepEqual([needPeel.name, needPeel.measure], ["lemon", "1"]);
  assert.deepEqual(allocateMealStock(partsOnly, p, today).deductions[0].zestedAfter, 0);
});

test("already zested fruit offers only juice, and literal bottled juice supplies plain juice", () => {
  const p = lemons("1", { zestedCount: 1 });
  const meal = dinner([juice, zest]);
  const list = buildShoppingList([meal], p, today);
  assert.equal(list.find(row => row.name === "lemon juice").sources[0].citrusReview.lines.length, 1);
  assert.equal(list.find(row => row.name.includes("zest")).needsReview, false);
  const [missing] = buildShoppingList([decide(meal, p, 1)], p, today);
  assert.equal(missing.name, "grated lemon zest");
  assert.equal(missing.needsReview, false);
  const bought = [batch("bottled", "bottled lemon juice", "1 tbsp"), ...lemons("1")];
  const pending = mealReadiness(dinner([juice]), bought, today);
  assert.equal(pending.shopping[0].measure, "15 ml");
  assert.deepEqual(createPantryIngredientSelector(bought)(["bottled lemon juice", "lemon juice"]), bought);
  for (const name of ["fresh lemons", "whole lemons", "fresh whole lemons"]) assert.equal(canonicalIngredient(name), "lemon");
  assert.equal(mealReadiness(dinner([["bottled lemon juice", "2 tbsp"]]), lemons("1"), today).missingCount, 1);
  assert.equal(mealReadiness(dinner([["freshly squeezed lemon juice", "2 tbsp"]]), bought, today).coverage, 0);
});

test("weekly shopping carries peel-only fruit forward for later juice and respects dinner order", () => {
  for (const [firstPart, secondPart, expected] of [["Zest", "Juice", "1"], ["Juice", "Zest", "2"]]) {
    const first = dinner([[`${firstPart} of 1 orange`, ""]]);
    const second = dinner([[`${secondPart} of 1 orange`, ""]], tomorrow);
    const [purchase] = buildShoppingList([second, first], [], today);
    assert.deepEqual([purchase.name, purchase.measure, purchase.mealDates], ["orange", expected, [today, tomorrow]]);
    assert.deepEqual(buildShoppingList([first, second], [batch("p", "oranges", expected)], today), []);
  }
});

test("a stated count reserves fruit while a measured line in the same dinner still needs confirmation", () => {
  const p = lemons("2");
  for (const part of ["Juice", "Zest"]) {
    const meal = dinner([juice, [`${part} of 1 lemon`, ""]]);
    const ready = mealReadiness(meal, p, today);
    assert.equal(ready.coveredCount, 1);
    assert.equal(ready.reviewCount, 1);
    assert.deepEqual(ready.shopping.map(row => row.measure), ["30 ml"]);
    const confirmed = decide(meal, p, 2);
    assert.equal(allocateMealStock(confirmed, p, today).pantry[0].measure, "0");
    assert.deepEqual(buildShoppingList([confirmed], p, today), []);
  }
});

test("fractional zest remains within the precise count when another dinner uses the intact remainder", () => {
  const z = dinner([["Zest of ⅓ lemon", ""]]);
  const whole = dinner([["lemon", "⅔"]], tomorrow);
  const start = { pantry: lemons("1"), meals: { [today]: z, [tomorrow]: whole } };
  const first = completeMeal(start, today, true, today + "T12:00:00Z");
  const second = completeMeal(first, tomorrow, true, tomorrow + "T12:00:00Z");
  assert.equal(second.pantry[0].measure, "0.333333333");
  assert.equal(second.pantry[0].zestedCount, Number(second.pantry[0].measure));
  assert.deepEqual(undoMeal(undoMeal(second, tomorrow), today).pantry, start.pantry);
});

test("a measured joint choice can use both an intact and a previously zested lemon", () => {
  const p = lemons("2", { zestedCount: 1 });
  for (const [lines, after, zestedAfter] of [
    [[juice, zest], "0", 0],
    [[juice, ["Zest of 1 lemon", ""]], "0", 0],
    [[["Juice of 1 lemon", ""], zest], "1", 1],
  ]) {
    const meal = dinner(lines);
    assert.equal(mealReadiness(meal, p, today).citrusReviews[0].availableCount, 2);
    const chosen = decide(meal, p, 2);
    const result = allocateMealStock(chosen, p, today);
    assert.equal(result.citrusReviews[0].status, "confirmed");
    assert.equal(result.pantry[0].measure, after);
    assert.equal(result.pantry[0].zestedCount ?? 0, zestedAfter);
    assert.deepEqual(buildShoppingList([chosen], p, today), []);
  }
});
