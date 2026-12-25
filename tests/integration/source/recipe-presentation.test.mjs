import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Children, createElement, isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

// Render the actual component graph without mounting hooks or touching data.
const sources = await createSourceLoader({ name: "recipe-presentation" });
after(() => sources.dispose());
const { RecipeCard } = await sources.import("app/components/RecipeCard.tsx");
const { RecipeDrawer } = await sources.import("app/components/RecipeDrawer.tsx");
const { ChefGrounding } = await sources.import("app/components/ChefGrounding.tsx");
const { ChefAnswerContent } = await sources.import("app/components/CookingTechniqueReferences.tsx");
const { ChosenDinner } = await sources.import("app/components/ChosenDinner.tsx");
const { DinnerAmounts } = await sources.import("app/components/DinnerAmounts.tsx");
const { DurablePlanView } = await sources.import("app/components/PlanView.tsx");
const { DurableShoppingView } = await sources.import("app/components/ShoppingView.tsx");
const { recipePantryDetails } = await sources.import("app/lib/recipe-browser.ts");
const { metricMeasure } = await sources.import("app/lib/recipe-presentation.ts");
const { createPlannedMeal } = await sources.import("app/lib/kitchen-state.ts");
const { applyKitchenCommand } = await sources.import("app/lib/kitchen-commands.ts");
const noop = () => {};
const recipe = {
  id: "wikibooks:test", title: "Test Rice", image: null, category: "Dinner", cuisine: "Home cooking",
  ingredients: [{ name: "rice", measure: "100 g" }, { name: "salt", measure: "to taste" }],
  instructions: ["First rinse the rice.", "Then simmer until cooked."], tags: [], servings: 2,
  sourceUrl: "https://en.wikibooks.org/wiki/Cookbook:Test_Rice",
  source: { name: "Wikibooks Cookbook", url: "https://en.wikibooks.org/wiki/Cookbook:Test_Rice", licenseId: "CC-BY-SA-4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", attributionText: "Wikibooks contributors. Formatting normalized; source wording retained." },
};
const drawer = (props = {}) => renderToStaticMarkup(createElement(RecipeDrawer, { recipe, pantry: ["rice"], metric: false, setMetric: noop, chefResult: null, close: noop, addToPlan: noop, addLabel: "Add to Monday", start: noop, ...props }));

test("metric ingredient display keeps Unicode and mixed fractions without rounding to a whole unit", () => {
  for (const [original, expected] of [
    ["1½ cups", "360 ml"], ["1 ½ cups", "360 ml"], ["1¾ cup", "420 ml"],
    ["1 1/2 tbsp", "22.5 ml"], ["½ cup", "120 ml"], ["¼ tsp", "1.25 ml"],
  ]) assert.equal(metricMeasure(original, true), expected, original);
});

test("metric ingredient display keeps fluid ounces distinct from mass ounces", () => {
  assert.equal(metricMeasure("8 fl oz", true), "236.59 ml");
  assert.equal(metricMeasure("8 fluid ounces", true), "236.59 ml");
  assert.equal(metricMeasure("8 oz", true), "226.8 g");
  assert.equal(metricMeasure("1 1/2 pounds", true), "680.39 g");
});

test("metric ingredient display retains existing metric precision and does not round a positive amount to zero", () => {
  for (const original of ["0.125 g", "1.234ml", "1½ kg", "500 millilitres", "1/10000 tsp"]) {
    assert.equal(metricMeasure(original, true), original);
  }
});

test("metric display preserves ranges, packages, qualifiers and compound amounts verbatim", () => {
  for (const original of [
    "1–2 tbsp", "1-2 cups", "⅓–½ cup", "1 to 2 cups", "1 (14 oz) can",
    "2 tbsp, divided", "2 cups plus 1 tbsp", "1 cup (240 ml)", "about 2 cups",
    "1/0 cup", "to taste", "3 cloves", "2 cans", " 1–2 cups ", "",
  ]) assert.equal(metricMeasure(original, true), original);
  assert.equal(metricMeasure(" 1½ cups ", false), " 1½ cups ");
});

test("recipe drawer renders accurate metric amounts and can show the untouched source measures", () => {
  const sourceRecipe = { ...recipe, ingredients: [
    { name: "yogurt", measure: "1½ cups" },
    { name: "flour", measure: "1¾ cup" },
    { name: "chile powder", measure: "1–2 tbsp" },
    { name: "water", measure: "8 fl oz" },
    { name: "butter", measure: "2 tbsp, divided" },
  ] };
  const before = structuredClone(sourceRecipe);
  const metric = drawer({ recipe: sourceRecipe, metric: true });
  for (const expected of ["360 ml", "420 ml", "1–2 tbsp", "236.59 ml", "2 tbsp, divided"]) {
    assert.ok(metric.includes(`<small>${expected}</small>`), expected);
  }
  const original = drawer({ recipe: sourceRecipe, metric: false });
  for (const ingredient of sourceRecipe.ingredients) assert.ok(original.includes(`<small>${ingredient.measure}</small>`), ingredient.measure);
  assert.deepEqual(sourceRecipe, before);
});

const groundingResult = {
  recipes: [recipe], generation: "ai", requestQuery: "Rice for dinner",
  sourceFacts: [{ recipeId: recipe.id, evidenceId: "I1", fact: "100 g rice" }], chefChanges: [],
  citations: [{ recipeId: recipe.id, title: recipe.title, sourceName: recipe.source.name, sourceUrl: recipe.sourceUrl }],
  retrieval: { method: "precomputed_embeddings", catalogCount: 166, constraintExcludedCount: 4, ranked: [{ recipeId: recipe.id, semanticScore: 0.9 }] },
};
const grounding = (overrides = {}) => renderToStaticMarkup(createElement(ChefGrounding, { result: { ...groundingResult, ...overrides }, openRecipe: noop }));

test("Chef grounding displays actual retrieval, exclusions, and linked canonical evidence", () => {
  const html = grounding();
  assert.match(html, /166 approved recipes checked/);
  assert.match(html, /Meaning, keywords and pantry/);
  assert.match(html, /4 excluded by your requirements/);
  assert.match(html, /1 source recipe retrieved/);
  assert.match(html, /For your request: Rice for dinner/);
  assert.match(html, /AI answer from retrieved recipes/);
  assert.match(html, /<blockquote>100 g rice<\/blockquote>/);
  assert.match(html, /Cited recipe excerpt/);
  assert.match(html, /href="https:\/\/en.wikibooks.org\/wiki\/Cookbook:Test_Rice"/);
  assert.doesNotMatch(html, /90%|confidence|similarity/);
});

test("catalog fallback retains real recipe excerpts and never claims an AI answer", () => {
  const html = grounding({ generation: "catalog_fallback", sourceFacts: [], retrieval: { method: "lexical_pantry", catalogCount: 166 } });
  assert.match(html, /Keywords and pantry/);
  assert.match(html, /Catalog fallback · No AI answer used/);
  assert.match(html, /Retrieved recipe excerpt/);
  assert.match(html, /<blockquote>100 g rice<\/blockquote>/);
  assert.doesNotMatch(html, /Cited recipe excerpt|AI answer from retrieved recipes|Meaning, keywords/);
});
test("cooking answers present a separate Chef tip and show evidence for the requested method step", () => {
  const context = { recipeId: recipe.id, purpose: "cooking", stepEvidenceId: "S1", methodStep: { number: 2, evidenceId: "S2" } };
  const result = { generation: "catalog_fallback", resolvedContext: context, sourceFacts: [], answer: recipe.instructions[1], cookingTip: "Lift a small spoonful to see the grains." };
  const answer = renderToStaticMarkup(createElement(ChefAnswerContent, { result }));
  assert.ok(answer.indexOf(result.answer) < answer.indexOf("Chef tip"));
  assert.match(answer, /Chef tip<\/strong><p>Lift a small spoonful/);
  const html = grounding(result);
  assert.match(html, /Recipe facts and a separately labeled AI cooking tip/);
  assert.match(html, /<blockquote>Then simmer until cooked\.<\/blockquote>/);
  assert.doesNotMatch(html, /No AI answer used|First rinse the rice/);
  const unmatched = grounding({ ...result, cookingTip: undefined, answerStatus: "needs_clarification", resolvedContext: { ...context, methodStep: { number: 3 } } });
  assert.doesNotMatch(unmatched, /<blockquote>/);
});
test("source-note evidence is displayed as the canonical note rather than an ingredient with the same number", () => {
  const sourceRecipe = { ...recipe, sourceNotes: ["Total time: 25 minutes.", "Protein: 12 g per serving."] };
  const html = grounding({ recipes: [sourceRecipe], sourceFacts: [], selectedEvidenceByRecipeId: { [recipe.id]: ["N2"] } });
  assert.match(html, /<blockquote>Protein: 12 g per serving\.<\/blockquote>/);
  assert.doesNotMatch(html, /<blockquote>to taste salt<\/blockquote>/);
  const cited = grounding({ recipes: [sourceRecipe], sourceFacts: [{ recipeId: recipe.id, evidenceId: "N1", fact: sourceRecipe.sourceNotes[0] }] });
  assert.match(cited, /<blockquote>Total time: 25 minutes\.<\/blockquote>/);
});

test("an unverified AI answer is distinct from a missing source or unavailable provider", () => {
  const html = grounding({ generation: "catalog_fallback", answerStatus: "unverified", sourceFacts: [], resolvedContext: { recipeId: recipe.id } });
  assert.match(html, /AI answer withheld · Original source available/);
  assert.match(html, /The AI answer could not be verified/);
  assert.match(html, /Retrieved recipe excerpt/);
  assert.doesNotMatch(html, /Question unsupported|No supported match|AI answer from retrieved recipes/);
});

test("no match stops without fabricating evidence, and missing semantic scores do not claim meaning search", () => {
  const html = grounding({ generation: "catalog_fallback", recipes: [], citations: [], sourceFacts: [] });
  assert.match(html, /0 source recipes retrieved/);
  assert.match(html, /Stop without guessing/);
  assert.match(html, /No supported match · No AI answer used/);
  assert.doesNotMatch(html, /Recipe evidence|<blockquote>/);
  assert.doesNotMatch(grounding({ retrieval: { method: "precomputed_embeddings", ranked: [{ semanticScore: null }] } }), /Meaning, keywords/);
});

test("text-first recipe cards show real counts and explicit view/add actions without fake imagery", () => {
  const html = renderToStaticMarkup(createElement(RecipeCard, { recipe, details: recipePantryDetails(recipe, []), featured: false, open: noop, add: noop, addLabel: "Add to Monday" }));
  assert.match(html, /0 of 2 ingredients in pantry/);
  assert.match(html, /Names only\. Amounts not checked\./);
  assert.match(html, /View recipe/);
  assert.match(html, /Add to Monday/);
  assert.match(html, /href="https:\/\/en.wikibooks.org\/wiki\/Cookbook:Test_Rice"/);
  assert.doesNotMatch(html, /recipe-image|food-placeholder|pantry match|42%|<img/);
});

test("real photos remain optional and coverage uses the same counts in cards and details", () => {
  const photographed = { ...recipe, image: "https://example.com/rice.jpg" };
  const html = renderToStaticMarkup(createElement(RecipeCard, { recipe: photographed, details: recipePantryDetails(recipe, ["rice", "salt"]), featured: true, open: noop }));
  assert.match(html, /<img[^>]+src="https:\/\/example.com\/rice.jpg"/);
  assert.match(html, /2 of 2 ingredients in pantry/);
  const details = drawer();
  assert.match(details, /1 of 2 ingredient names match your pantry\. Amounts haven’t been checked\./);
  assert.doesNotMatch(details, /drawer-hero|No changes suggested yet|changes-panel/);
});

test("procedural sentences ending in instructions, directions or method stay in one complete cooking method", () => {
  for (const instruction of ["Cook rice according to package instructions", "Prepare rice according to the directions", "Mix using the folding method"]) {
    const source = { ...recipe, instructions: ["Boil water.", instruction, "Drain and serve."] };
    const before = structuredClone(source);
    const html = drawer({ recipe: source });
    assert.doesNotMatch(html, /Choose cooking method/);
    assert.match(html, /3 steps/);
    for (const step of source.instructions) assert.ok(html.includes(`<p>${step}</p>`), step);
    assert.deepEqual(source, before);
  }
});

test("recognised numbered appliance headings still offer separate cooking methods", () => {
  const source = { ...recipe, instructions: ["1. Stovetop instructions:", "1. Simmer for 10 minutes.", "2. Oven directions:", "1. Bake for 20 minutes."] };
  const html = drawer({ recipe: source });
  assert.match(html, /Choose cooking method/);
  assert.match(html, />Stovetop<\/button>/);
  assert.match(html, />Oven<\/button>/);
  assert.match(html, /<p>Simmer for 10 minutes\.<\/p>/);
});

test("a standalone Method heading stays separate from its cooking actions", () => {
  const source = { ...recipe, instructions: ["Method:", "Rinse the rice.", "Simmer for 10 minutes."] };
  const html = drawer({ recipe: source });
  assert.match(html, /2 steps/);
  assert.doesNotMatch(html, /<p>Method:?<\/p>/);
  assert.match(html, /<p>Rinse the rice\.<\/p>/);
});

test("planned dinner amounts are primary, overrides are final, and originals start collapsed", () => {
  const meal = createPlannedMeal("2026-10-19", recipe);
  meal.servings = 4;
  meal.ingredientOverrides = { "0": "350 g" };
  const before = structuredClone({ recipe, meal });
  const html = drawer({ plannedMeal: meal });
  assert.match(html, /Ingredients for your dinner/);
  assert.match(html, /4 servings/);
  const main = html.slice(html.indexOf('aria-label="Planned dinner ingredients"'), html.indexOf('<details class="original-ingredients"'));
  assert.match(main, /350 g/);
  assert.doesNotMatch(main, /700 g|100 g/);
  assert.match(main, /to taste, review for 2 batches/);
  assert.match(html, /<details class="original-ingredients"><summary>Original recipe quantities<\/summary>/);
  assert.match(html, /<small>100 g<\/small>/);
  assert.doesNotMatch(html, /<details[^>]*original-ingredients[^>]*open/);
  assert.deepEqual({ recipe, meal }, before);
});

test("planned quantities scale once, and recipes with unknown servings stay in batches", () => {
  const meal = createPlannedMeal("2026-10-19", { ...recipe, servings: undefined });
  meal.batches = 2;
  const html = drawer({ plannedMeal: meal });
  assert.match(html, /2 recipe batches/);
  assert.match(html, /<small>200 g<span class="amount-basis">Scaled from source<\/span><\/small>/);
  assert.match(html, /<small>100 g<\/small>/);
});

test("dinner amount editing shows the scaled personal baseline separately from the final override", () => {
  const meal = createPlannedMeal("2026-10-19", recipe);
  meal.servings = 1;
  meal.planningIngredients[0].measure = "300 g";
  meal.personalAmountIndices = [0];
  meal.ingredientOverrides = { "0": "175 g" };
  const html = renderToStaticMarkup(createElement(DinnerAmounts, { meal, patch: noop }));
  assert.match(html, /Personal amount · scaled for this dinner\. Baseline: 150 g/);
  assert.match(html, /placeholder="150 g"/);
  assert.match(html, /value="175 g"/);
  assert.match(html, /Dinner override \(final amount for this dinner\)/);
  assert.doesNotMatch(html, /87\.5 g/);
});

test("the chickpea amount editor only displays a saved override after confirmation for the selected form", () => {
  const ingredient = { name: "150 g of dry or 500 g of cooked chickpeas", measure: "" };
  const meal = createPlannedMeal("2026-10-19", { ...recipe, servings: 6, ingredients: [ingredient] });
  meal.servings = 3;
  meal.ingredientOverrides[0] = "200 g";
  const editor = () => renderToStaticMarkup(createElement(DinnerAmounts, { meal, patch: noop }));
  assert.match(editor(), /75 g dry or 250 g cooked/);
  assert.doesNotMatch(editor(), /value="200 g"/);
  const choice = { form: "cooked", ingredientIndex: 0, sourceName: ingredient.name };
  meal.chickpeaChoices = [choice];
  assert.match(editor(), /placeholder="250 g"/);
  assert.doesNotMatch(editor(), /value="200 g"/);
  meal.chickpeaChoices = [{ ...choice, useSavedAmount: true }];
  assert.match(editor(), /value="200 g"/);
  assert.match(editor(), /Dinner override \(final amount for this dinner\)/);
});

test("chickpea form review keeps the reviewed dinner snapshot when portions change", async () => {
  const { ChickpeaFormReview, ChickpeaSoakNote } = await sources.import("app/components/ChickpeaFormReview.tsx");
  const { dinnerChickpeaReviews } = await sources.import("app/lib/quantities.ts");
  const meal = createPlannedMeal("2026-10-19", { ...recipe, servings: 6,
    ingredients: [{ name: "150 g of dry or 500 g of cooked chickpeas", measure: "" }],
    instructions: ["If using dry chickpeas, wash, then soak for 12 hours."] });
  const [snapshot] = dinnerChickpeaReviews(meal);
  const dialog = () => renderToStaticMarkup(createElement(ChickpeaFormReview, { meal, snapshot,
    current: dinnerChickpeaReviews(meal)[0], save: noop, close: noop, returnFocus: { current: null } }));
  assert.match(dialog(), /Dry chickpeas · 150 g/);
  assert.match(dialog(), /Cooked chickpeas · 500 g/);
  assert.match(dialog(), /soak dry chickpeas for 12 hours/);
  for (const step of ["Do not soak dry chickpeas for 12 hours.", "Soak the beans for 12 hours. Add the cooked chickpeas."]) {
    const other = { ...meal, recipe: { ...meal.recipe, instructions: [step] } };
    assert.equal(renderToStaticMarkup(createElement(ChickpeaSoakNote, { meal: other })), "");
  }
  meal.servings = 3;
  assert.match(dialog(), /This dinner changed/);
  assert.doesNotMatch(dialog(), /Save chickpea choice/);
});

test("the garbanzo stew chooser offers drained cooked chickpeas and 15 oz cans at the dinner's portions", async () => {
  const { ChickpeaFormReview } = await sources.import("app/components/ChickpeaFormReview.tsx");
  const { dinnerChickpeaReviews } = await sources.import("app/lib/quantities.ts");
  const source = { measure: "2 cups", name: "cooked chickpeas (garbanzo beans), drained or 1 can (15 ounces) chickpeas, rinsed and drained" };
  const meal = createPlannedMeal("2026-10-19", { ...recipe, servings: 4, ingredients: [source] });
  meal.servings = 2;
  const dialog = () => {
    const [snapshot] = dinnerChickpeaReviews(meal);
    return renderToStaticMarkup(createElement(ChickpeaFormReview, { meal, snapshot, current: snapshot, save: noop, close: noop, returnFocus: { current: null } }));
  };
  assert.match(dialog(), /Cooked chickpeas · 1 cup/);
  assert.match(dialog(), /Canned chickpeas \(15 oz\) · 0\.5 cans?/);
  assert.match(dialog(), /rinse and drain them/);
  assert.doesNotMatch(dialog(), /Dry chickpeas|soak/);
  meal.chickpeaChoices = [{ ingredientIndex: 0, sourceName: source.name, form: "canned" }];
  meal.ingredientOverrides[0] = "300 g";
  assert.match(dialog(), /saved amount of 300 g is in different units/);
  assert.doesNotMatch(dialog(), /type="checkbox"/);
  const amountField = componentNodes(DinnerAmounts, { meal, patch: noop }).find(node => node.props.validate && node.props["aria-label"]?.startsWith("canned chickpeas"));
  assert.ok(amountField);
  assert.match(amountField.props.validate("1 cup"), /cans?/);
  assert.equal(amountField.props.validate("0.5 cans"), "");
  assert.equal(amountField.props.validate(""), "");
  meal.ingredientOverrides[0] = "0.25 can";
  assert.match(dialog(), /Use my saved amount of 0\.25 can for canned chickpeas/);
  for (const [form, amount, preparation] of [
    ["canned", /Using 0\.5 cans? of canned chickpeas \(15 oz\)/, /Rinse and drain the canned chickpeas/],
    ["cooked", /Using 1 cup cooked chickpeas/, /Drain the cooked chickpeas/],
  ]) {
    meal.chickpeaChoices[0].form = form;
    const readiness = { coveredCount: 1, partialCount: 0, reviewCount: 0, missingCount: 0, shopping: [], chickpeaReviews: dinnerChickpeaReviews(meal) };
    const chosen = renderToStaticMarkup(createElement(ChosenDinner, { meal, readiness, today: meal.date, methods: [], heading: { current: null } }));
    assert.match(chosen, amount);
    assert.match(chosen, preparation);
  }
  assert.match(dialog(), /This choice uses the recipe’s cooked amount/);
  assert.doesNotMatch(dialog(), /type="checkbox"/);
});

test("an unsized can opens a batch correction with a package-size example and its original count", async () => {
  const { PantryBatchEditor } = await sources.import("app/components/PantryBatchEditor.tsx");
  const batch = { id: "tin", name: "chickpeas", measure: "2 cans" };
  const html = renderToStaticMarkup(createElement(PantryBatchEditor, { snapshot: batch, current: batch, command: noop, close: noop, done: noop, reload: noop }));
  assert.match(html, /Check the size printed on the can/);
  assert.match(html, /canned chickpeas \(15 oz\)/);
  assert.match(html, /value="2 cans"/);
  assert.doesNotMatch(html, /Enter “dry chickpeas”/);
});

test("missing planned amounts remain explicitly unresolved instead of inventing a quantity", () => {
  const unclear = { ...recipe, ingredients: [{ name: "Any topping", measure: "" }] };
  const meal = createPlannedMeal("2026-10-19", unclear);
  const html = drawer({ recipe: unclear, plannedMeal: meal });
  assert.match(html, /Amount needs review/);
  assert.doesNotMatch(html, /As needed/);
});

test("recipe details retain visible attribution, license, original wording and step order", () => {
  const html = drawer();
  assert.match(html, /Wikibooks contributors\. Formatting normalized; source wording retained\./);
  assert.match(html, /href="https:\/\/creativecommons.org\/licenses\/by-sa\/4.0\/"/);
  assert.match(html, /CC-BY-SA-4\.0/);
  assert.ok(html.indexOf("First rinse the rice.") < html.indexOf("Then simmer until cooked."));
  assert.match(html, /Start cooking/);
  assert.match(html, /Add to Monday/);
  assert.doesNotMatch(html, /Original recipe quantities/);
});

test("the changes panel appears only for actual changes to the selected recipe", () => {
  const chefResult = { chefChanges: [{ recipeId: recipe.id, change: "Use less salt", reason: "To your taste" }], sourceFacts: [] };
  assert.match(drawer({ chefResult }), /Use less salt/);
  assert.match(drawer({ chefResult }), /<h3>Chef’s changes<\/h3>/);
  assert.doesNotMatch(drawer({ chefResult: { ...chefResult, chefChanges: [{ ...chefResult.chefChanges[0], recipeId: "other" }] } }), /changes-panel|Use less salt/);
});

const planProps = { week: "2026-10-19", today: "2026-10-21", setWeek: noop, meals: {}, command: noop, chooseMeal: noop, chooseDay: noop, cookMeal: noop, reviewDate: null, setReviewDate: noop, generatePlan: noop, preferReviewedMains: true, setPreferReviewedMains: noop, openMeal: noop, markCooked: noop, undoCooked: noop, goShopping: noop, catalogState: "ready", retryCatalog: noop, planningNotice: "" };
const plan = (props = {}) => renderToStaticMarkup(createElement(DurablePlanView, { ...planProps, ...props }));

function componentNodes(component, props) {
  function elements(element) {
    if (!isValidElement(element)) return [];
    return [element, ...Children.toArray(element.props.children).flatMap(elements)];
  }
  let nodes;
  function Capture() {
    nodes = elements(component(props));
    return null;
  }
  renderToStaticMarkup(createElement(Capture));
  return nodes;
}

function originalYieldInput(editorProps) {
  const field = componentNodes(DinnerAmounts, editorProps).find(node => node.props["aria-label"] === "Original servings Thu, Oct 22");
  assert.ok(field, "selected dinner has an original servings field");
  const input = componentNodes(field.type, field.props).find(node => node.type === "input");
  return { change: value => input.props.onChange({ target: { value } }), validate: field.props.validate };
}

test("Chef and Plan original-yield inputs send the half-batch patch for the selected dinner", () => {
  const meal = createPlannedMeal("2026-10-22", { ...recipe, servings: undefined });
  meal.batches = 0.5;
  meal.ingredientOverrides = { "1": "3" };
  const other = createPlannedMeal("2026-10-21", recipe);
  const chefPatches = [], planCommands = [];
  const chef = componentNodes(ChosenDinner, { meal, today: meal.date, methods: [], patch: value => chefPatches.push(value) });
  const plan = componentNodes(DurablePlanView, { ...planProps, meals: { [other.date]: other, [meal.date]: meal }, command: intent => planCommands.push(intent) });

  for (const surface of [chef, plan]) {
    const editor = surface.find(node => node.type === DinnerAmounts && node.props.meal.id === meal.id);
    assert.ok(editor, "selected dinner has an amounts editor");
    originalYieldInput(editor.props).change("4");
  }
  const patch = { baseServings: 4, servings: 2, batches: 0.5 };
  assert.deepEqual(chefPatches, [patch]);
  assert.deepEqual(planCommands, [{ type: "ChangeDinnerAmounts", date: meal.date, expectedMealId: meal.id, patch }]);
});

test("invalid source yields and unsupported quarter-batch conversions explain the correction and send no patch", () => {
  const meal = createPlannedMeal("2026-10-22", { ...recipe, servings: undefined });
  meal.batches = 0.25;
  const patches = [];
  const field = originalYieldInput({ meal, patch: value => patches.push(value) });
  const sourceRange = /whole source yield from 1 to 10000/;
  const wholeServings = /1–100 whole servings/;
  for (const [value, correction] of [
    ["0", sourceRange], ["10001", sourceRange], ["1.5", sourceRange],
    ["2", wholeServings], ["401", wholeServings], ["404", wholeServings],
  ]) {
    assert.match(field.validate(value), correction, value);
    field.change(value);
    assert.deepEqual(patches, [], value);
  }
});

test("changing a known yield preserves the portion ratio and clearing requires supported batches", () => {
  let meal = createPlannedMeal("2026-10-22", { ...recipe, servings: 49 });
  meal.servings = 1;
  const patches = [];
  function patch(value) {
    patches.push(value);
    meal = { ...meal, ...value };
  }
  originalYieldInput({ meal, patch }).change("98");
  const doubledYield = { baseServings: 98, servings: 2, batches: 1 / 49 };
  assert.deepEqual(patches, [doubledYield]);

  const field = originalYieldInput({ meal, patch });
  assert.match(field.validate(""), /quarter-batch increments before clearing the yield/);
  field.change("");
  assert.deepEqual(patches, [doubledYield]);

  meal = { ...meal, servings: 98 };
  originalYieldInput({ meal, patch }).change("");
  assert.deepEqual(patches, [doubledYield, { baseServings: null, servings: null, batches: 1 }]);
});

test("compact weekly plan marks only today and provides a current-week shortcut", () => {
  const html = plan();
  assert.equal((html.match(/aria-current="date"/g) ?? []).length, 1);
  assert.match(html, /aria-label="Wed, Oct 21" aria-current="date"/);
  assert.match(html, /class="today-badge">Today/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>This week<\/button>/);
  assert.match(html, /0 of 7 dinners planned/);
  assert.doesNotMatch(html, /Make the week easier|empty-day|day-image/);
  const otherWeek = plan({ week: "2026-10-26" });
  assert.doesNotMatch(otherWeek, /aria-current="date"|today-badge/);
  assert.match(otherWeek, /<button class="secondary-button">This week<\/button>/);
});

test("known servings stay prominent without duplicate batches or invented dinner photos", () => {
  const meal = createPlannedMeal("2026-10-21", recipe);
  meal.servings = 4;
  const before = structuredClone(meal);
  const html = plan({ meals: { [meal.date]: meal } });
  assert.match(html, /Cook for/);
  assert.match(html, /aria-label="Servings Wed, Oct 21"[^>]*value="4"/);
  assert.match(html, /<span>servings<\/span>/);
  assert.match(html, /aria-label="Open Test Rice on Wed, Oct 21"/);
  assert.match(html, /aria-label="Cook Test Rice Wed, Oct 21"/);
  assert.doesNotMatch(html, /recipe batches|day-image/);
  assert.deepEqual(meal, before);
  const unknown = createPlannedMeal("2026-10-21", { ...recipe, servings: undefined });
  assert.match(plan({ meals: { [unknown.date]: unknown } }), /Recipe batches/);
});

const shoppingItems = [
  { key: "2026-10-19:rice", name: "Rice", measure: "200 g", requiredMeasure: "300 g", pantryMeasure: "100 g", needsReview: false, notes: ["Rice dinner: 300 g minus stock"], recipeTitles: ["Rice dinner"], mealDates: ["2026-10-21"] },
  { key: "2026-10-19:oil", name: "Oil", measure: "10 ml", requiredMeasure: "10 ml", pantryMeasure: "", needsReview: false, notes: [], recipeTitles: ["Rice dinner"], mealDates: ["2026-10-21"] },
  { key: "2026-10-19:salt", name: "Salt", measure: "Review amount", requiredMeasure: "To taste", pantryMeasure: "", needsReview: true, notes: ["Unclear source amount"], recipeTitles: ["Rice dinner"], mealDates: ["2026-10-21", "2026-10-22"] },
].map((item, index) => ({ ...item, sources: item.mealDates.map(date => ({ date, mealId: `dinner-${date}`, ingredientIndexes: [index], reviewWarnings: [] })) }));
const shoppingProps = { items: shoppingItems, checked: { "2026-10-19:rice": true }, command: noop, hasPlan: true, goPlan: noop, meals: {}, review: null, setReview: noop, week: "2026-10-19" };
const shopping = (props = {}) => renderToStaticMarkup(createElement(DurableShoppingView, { ...shoppingProps, ...props }));

test("shopping keeps unchecked review rows first and bought items collapsed below", () => {
  const before = structuredClone(shoppingItems);
  const html = shopping();
  const pending = html.slice(html.indexOf('aria-label="To buy"'), html.indexOf('<details class="bought-items"'));
  assert.match(html, /2 items left/);
  assert.ok(pending.indexOf("Bought Salt") < pending.indexOf("Bought Oil"));
  assert.doesNotMatch(pending, /Bought Rice/);
  assert.match(html, /<details class="bought-items"><summary>Bought \(1\)<\/summary>/);
  assert.match(html, /aria-label="Bought Rice 200 g" checked=""/);
  assert.match(html, /Review Salt for Wed, Oct 21/);
  assert.match(html, /Review Salt for Thu, Oct 22/);
  assert.doesNotMatch(html, /Shop once, cook all week|At a glance/);
  assert.deepEqual(shoppingItems, before);
});

test("shopping calculations remain collapsed and distinct from all-bought and empty states", () => {
  const html = shopping();
  assert.match(html, /<details class="calculation-details"><summary>See calculation<\/summary><small>Plan: 300 g\. Pantry: 100 g/);
  assert.match(html, /Unclear source amount/);
  assert.doesNotMatch(html, /<details[^>]*open/);
  assert.match(shopping({ checked: Object.fromEntries(shoppingItems.map((item) => [item.key, true])) }), /Everything on this list is checked/);
  assert.match(shopping({ items: [] }), /No remaining shopping for these dinners/);
  assert.match(shopping({ items: [], hasPlan: false }), /Plan a few dinners first/);
});

test("shopping preparation explanations are visible without expanding calculations", () => {
  const preparationNote = "Cooked and uncooked amounts are kept separate.";
  const html = shopping({ items: [{ ...shoppingItems[0], key: "cooked-rice", name: "Cooked rice", needsReview: true, preparationNote }], checked: {} });
  assert.match(html, /Review preparation/);
  assert.ok(html.indexOf(preparationNote) < html.indexOf('<details class="calculation-details"'));
  assert.doesNotMatch(html, /<details[^>]*open/);
});

test("shopping check, uncheck and reset actions alter only checks in the selected week", () => {
  let state = { schemaVersion: 2, migratedLegacy: true, pantry: [{ id: "rice", name: "Rice", measure: "100 g" }], meals: { "2026-10-19": createPlannedMeal("2026-10-19", recipe) }, shoppingChecked: { "2026-10-19:rice": true, "2026-10-26:rice": true } };
  const pantry = state.pantry, meals = state.meals;
  let sequence = 0;
  const props = { ...shoppingProps, command: (intent, commandId = `check-${sequence++}`) => {
    const previous = state;
    state = applyKitchenCommand(previous, { ...intent, commandId, expectedRevision: 0 }, { revision: 0 });
    return state !== previous;
  } };
  const nodes = componentNodes(DurableShoppingView, props);
  const click = checked => ({ nativeEvent: { detail: 1 }, currentTarget: { checked } });
  nodes.find((node) => node.props?.["aria-label"] === "Bought Salt Review amount").props.onChange(click(true));
  assert.equal(state.shoppingChecked["2026-10-19:salt"], true);
  nodes.find((node) => node.props?.["aria-label"] === "Bought Rice 200 g").props.onChange(click(false));
  assert.equal(state.shoppingChecked["2026-10-19:rice"], false);
  nodes.find((node) => node.type === "button" && node.props.children === "Uncheck all").props.onClick();
  assert.deepEqual(state.shoppingChecked, { "2026-10-26:rice": true });
  assert.equal(state.pantry, pantry);
  assert.equal(state.meals, meals);
});

test("an unsupported pinned question keeps the original source accessible without presenting an arbitrary quote as proof", () => {
  const html = grounding({ sourceFacts: [], citations: [], answerStatus: "unsupported", resolvedContext: { recipeId: recipe.id } });
  assert.match(html, /does not establish the requested answer/);
  assert.match(html, /Open evidence for Test Rice/);
  assert.match(html, /Original source/);
  assert.doesNotMatch(html, /<blockquote>/);
});

test("calculated dinner amounts label overrides separately from original source evidence", async () => {
  const { PlanningFacts } = await sources.import("app/components/PlanningFacts.tsx");
  const html = renderToStaticMarkup(createElement(PlanningFacts, { result: { resolvedContext: { servings: 4 }, planningFacts: [{ recipeId: recipe.id, ingredientIndex: 0, name: "rice", measure: "350 g", needsReview: false, basis: "saved_override" }] } }));
  assert.match(html, /Your dinner amounts/); assert.match(html, /4 servings/); assert.match(html, /350 g/); assert.match(html, /Saved amount override/);
  const source = grounding({ answerKind: "planning_quantities", generation: "catalog_fallback", resolvedContext: { recipeId: recipe.id }, evidenceRetrieval: { [recipe.id]: { method: "full_recipe", complete: false } } });
  assert.match(source, /No AI calculation/); assert.match(source, /Original ingredient evidence/); assert.match(source, /100 g rice/);
  assert.doesNotMatch(source, /Catalog fallback|Complete recipe evidence/);
});

test("structured AI discovery identifies selection separately from a verified factual answer", () => {
  const html = grounding({ answerStatus: "answered", verification: { status: "not_required" } });
  assert.match(html, /AI selected recipes · Original source excerpts/);
  assert.doesNotMatch(html, /AI answer from retrieved recipes|Answer evidence checked/);
});
