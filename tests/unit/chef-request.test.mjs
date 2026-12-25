import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "chef-request" });
after(() => loader.dispose());
const { buildChefRequest, buildCookingContext } = await loader.import("app/lib/chef-request.ts");
const { chefMealHash, chefRecipeHash } = await loader.import("app/lib/chef-context.ts");
const { createPlannedMeal } = await loader.import("app/lib/kitchen-state.ts");
const { DEFAULT_COOKING_PROFILE } = await loader.import("app/lib/kitchen-types.ts");

const today = "2026-12-12";
const recipes = ["rice", "beans", "soup", "salad", "pasta"].map(id => ({
  id, title: id, image: null, category: "Dinner", cuisine: "", tags: [], servings: 2,
  source: { name: "Test", url: "https://example.test" }, sourceUrl: "https://example.test/" + id,
  ingredients: [{ name: id, measure: "200 g" }], instructions: ["Cook until tender."],
}));
const previous = (...ids) => ({ recipes, recommendations: ids.map(recipeId => ({ recipeId })) });
const input = {
  query: "What should I cook?", today, kitchenRevision: 7, pantry: [], meals: {}, catalogRecipes: recipes,
  profile: { ...DEFAULT_COOKING_PROFILE, allergies: ["peanuts"] },
  settings: { provider: "ollama", ollamaModel: "local-model", openaiModel: "remote-model" },
  pinnedRecipe: null, chefMealDate: null, selectionDate: null, chefPortions: "", chefResult: null,
  chefTurns: [{ query: "Something quick?", answer: "Try rice." }], refinements: ["Under 30 minutes"],
};

test("planning sends eligible batches, selected portions, three previous IDs in recipe order and the latest three turns", async () => {
  const { body, continuingDiscussion } = await buildChefRequest({
    ...input, selectionDate: "2026-12-14", chefPortions: "4",
    settings: { ...input.settings, provider: "openai" },
    pantry: [
      { id: "old", name: "rice", measure: "1 kg", useBy: "2026-12-11" },
      { id: "fresh", name: "rice", measure: "200 g", useBy: today },
      { id: "empty", name: "rice", measure: "0 g" },
      { id: "extra", name: "rice", measure: "100 g" },
      { id: "unknown", name: "beans", measure: "" },
    ],
    chefResult: previous("pasta", "salad", "soup", "beans"),
    chefTurns: [1, 2, 3, 4].map(n => ({ query: "Q" + n, answer: "A" + n })),
  });
  assert.equal(continuingDiscussion, true);
  assert.deepEqual(JSON.parse(JSON.stringify(body)), {
    query: input.query, profile: input.profile, provider: "openai", model: "remote-model",
    pantry: [{ name: "rice", quantity: "200 g" }, { name: "rice", quantity: "100 g" }, { name: "beans" }],
    context: { kitchenRevision: 7, today, purpose: "planning", targetDate: "2026-12-14", servings: 4,
      previousRecipeIds: ["beans", "soup", "salad"] },
    history: [
      { role: "user", content: "Q2" }, { role: "assistant", content: "A2" },
      { role: "user", content: "Q3" }, { role: "assistant", content: "A3" },
      { role: "user", content: "Q4" }, { role: "assistant", content: "A4" },
    ],
    refinements: input.refinements,
  });
});

test("a follow-up can target one recommendation, but ambiguous or unrelated requests stay open", async () => {
  const followUp = { ...input, query: "Can I freeze THAT ONE?", chefResult: previous("beans") };
  const { body } = await buildChefRequest(followUp);
  assert.deepEqual(body.context, { kitchenRevision: 7, today, purpose: "planning", targetDate: today,
    recipeId: "beans", recipeHash: await chefRecipeHash(recipes[1]), previousRecipeIds: ["beans"] });
  assert.deepEqual(body.refinements, []);
  assert.equal(body.model, "local-model");
  for (const request of [{ ...followUp, chefResult: previous("beans", "rice") }, { ...followUp, query: "Other ideas?" }]) {
    const { body } = await buildChefRequest(request);
    assert.equal(body.context.recipeId, undefined);
    assert.deepEqual(body.refinements, input.refinements);
  }
});

test("a pinned saved dinner takes precedence over a previous recommendation and supplies the target date and hashes", async () => {
  const pinnedRecipe = recipes[0];
  const meal = createPlannedMeal("2026-12-15", pinnedRecipe, true, { id: "dinner" });
  const { body } = await buildChefRequest({ ...input, query: "Can I reheat it?", chefResult: previous("beans"),
    pinnedRecipe, chefMealDate: meal.date, meals: { [meal.date]: meal } });
  assert.deepEqual(body.context, { kitchenRevision: 7, today, purpose: "planning", targetDate: meal.date,
    recipeId: pinnedRecipe.id, recipeHash: await chefRecipeHash(pinnedRecipe), previousRecipeIds: ["beans"],
    mealId: meal.id, mealDate: meal.date, mealHash: await chefMealHash(meal) });
  assert.deepEqual(body.refinements, []);
});

test("cooking uses the session recipe outside the catalog and keeps history only for the same recipe and date", async () => {
  const cookingRecipe = recipes[0];
  const override = { purpose: "cooking", recipeId: cookingRecipe.id, targetDate: today, stepEvidenceId: "S1" };
  const request = { ...input, cookingRecipe, catalogRecipes: [], pinnedRecipe: cookingRecipe, override,
    chefPortions: "4", chefResult: previous("beans") };
  const { body, continuingDiscussion } = await buildChefRequest(request);
  assert.equal(continuingDiscussion, true);
  assert.deepEqual(body.context, { kitchenRevision: 7, today, recipeHash: await chefRecipeHash(cookingRecipe), ...override });
  assert.deepEqual(body.history, [{ role: "user", content: "Something quick?" }, { role: "assistant", content: "Try rice." }]);
  assert.deepEqual(body.refinements, []);
  for (const change of [{ chefMealDate: "2026-12-15" }, { pinnedRecipe: recipes[1] }]) {
    const result = await buildChefRequest({ ...request, ...change });
    assert.equal(result.continuingDiscussion, false);
    assert.deepEqual(result.body.history, []);
  }
});

test("cooking step help keeps the session hashes and source step when the catalog and plan change", async () => {
  const recipe = { ...recipes[0], instructions: ["Rinse the rice.", "Cook until tender."] };
  const plannedMeal = createPlannedMeal("2026-12-14", recipe, true, { id: "original" });
  const replacement = createPlannedMeal(plannedMeal.date, recipes[1], true, { id: "replacement" });
  const query = "Explain this step";
  const override = await buildCookingContext({ recipe, instructions: recipe.instructions, step: 1, plannedMeal }, query, today);
  const { body } = await buildChefRequest({
    ...input, query, override, cookingRecipe: recipe, meals: { [plannedMeal.date]: replacement },
  });
  assert.deepEqual(body.context, {
    kitchenRevision: 7, today, purpose: "cooking", targetDate: plannedMeal.date,
    recipeId: recipe.id, recipeHash: await chefRecipeHash(recipe),
    mealId: plannedMeal.id, mealDate: plannedMeal.date, mealHash: await chefMealHash(plannedMeal),
    stepEvidenceId: "S2", methodStep: { number: 2, evidenceId: "S2" },
  });
});
