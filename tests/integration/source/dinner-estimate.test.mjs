import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "dinner-estimate" });
after(() => loader.dispose());
const { DinnerEstimate } = await loader.import("app/components/DinnerEstimate.tsx");
const { DEMO_RECIPES } = await loader.import("app/lib/demo-recipes.ts");
const { createPlannedMeal } = await loader.import("app/lib/kitchen-state.ts");
const { mealReadiness } = await loader.import("app/lib/quantities.ts");
const date = "2026-11-20";
const frittata = DEMO_RECIPES.find(recipe => recipe.id === "everyday-potato-onion-frittata");
const pasta = DEMO_RECIPES.find(recipe => recipe.id === "everyday-garlic-tomato-pasta");

function estimate(recipe, pantry) {
  const meal = createPlannedMeal(date, recipe);
  const readiness = mealReadiness(meal, pantry, date);
  return renderToStaticMarkup(createElement(DinnerEstimate, { compact: true, meal, readiness }));
}

function frittataPantry(eggs, includePepper = false) {
  return frittata.ingredients.filter(item => includePepper || item.name !== "black pepper")
    .map(item => ({ ...item, id: item.name, measure: item.name === "eggs" ? eggs : item.measure }));
}

test("empty-Pantry cards name two measured foods in recipe order and count every remaining row", () => {
  const first = estimate(frittata, []);
  assert.match(first, /Needs 4 more eggs and 350 g more potatoes<small>Plus 5 other shortages/);
  assert.match(first, /Shopping needs \(7\)/);
  assert.match(first, /<strong>black pepper<\/strong>: 1.25 ml/);
  const second = estimate(pasta, []);
  assert.match(second, /Needs 200 g more pasta and 400 g more canned chopped tomatoes<small>Plus 6 other shortages/);
  assert.match(second, /Shopping needs \(8\)/);
});

test("partial food coverage shows the shortfall and a seasoning-only deficit stays measured", () => {
  assert.match(estimate(frittata, frittataPantry("2")), /Needs 2 more eggs<small>Plus 1 other shortage/);
  assert.match(estimate(frittata, frittataPantry("4")), /Needs 1.25 ml more black pepper<\/p>/);
  assert.match(estimate(frittata, frittataPantry("4", true)), /Known quantities are covered/);
});

test("an unmeasured food leads ahead of a confirmed seasoning without becoming a measured purchase", () => {
  for (const amount of ["", "50 g"]) {
    const mixed = estimate(frittata, frittataPantry(amount));
    assert.match(mixed, /class="estimate-outcome">Review amount: eggs\.<small>Needs 1.25 ml more black pepper<\/small><\/p>/);
    assert.match(mixed, /Shopping needs \(2\)/);
    assert.doesNotMatch(mixed, /Needs 4 more eggs|other shortages?|Known quantities are covered/);
    const onlyReview = estimate(frittata, frittataPantry(amount, true));
    assert.match(onlyReview, /Check the amounts for this dinner/);
    assert.match(onlyReview, /Review amount: eggs/);
  }
});
