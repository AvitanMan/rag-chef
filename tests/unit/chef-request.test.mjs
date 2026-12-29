import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "chef-request" });
after(() => loader.dispose());
const { buildChefRequest, buildCookingContext } = await loader.import("app/lib/chef-request.ts");
const { parseChefRequest } = await loader.import("app/lib/chef-schema.ts");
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

test("cooking follows a reservation across steps only within the same dinner, method and session", async () => {
  const recipe = { ...recipes[4], instructions: ["Reserve 1 cup of pasta water.", "Stir ¼ cup of it into the sauce."] };
  const plannedMeal = createPlannedMeal(today, recipe, true, { id: "original" });
  const cookingSession = { id: "session-one", method: "Stovetop", recipe, plannedMeal, instructions: recipe.instructions };
  const request = { ...input, cookingSession, catalogRecipes: [], pinnedRecipe: recipe, chefMealDate: today,
    meals: { [today]: plannedMeal }, chefPortions: "4", chefResult: previous("beans") };
  const query = "How much pasta water should I save?";
  const first = await buildChefRequest({ ...request, query,
    override: { purpose: "cooking", recipeId: recipe.id, mealDate: today, targetDate: today, stepEvidenceId: "S1" } });
  assert.equal(first.body.context.recipeHash, await chefRecipeHash(recipe), "use the session recipe outside the catalog");
  assert.deepEqual(first.body.history, [], "the planning conversation does not identify a cooking ingredient");
  const followUp = "How much of that goes in now?";
  const override = await buildCookingContext({ ...cookingSession, step: 1 }, followUp, today);
  const answer = "Reserve 1 cup of pasta water.";
  const next = { ...request, query: followUp, override, chefTurns: [{ query, answer, cookingScope: first.cookingScope }] };
  const { body, continuingDiscussion } = await buildChefRequest(next);
  assert.equal(continuingDiscussion, true);
  assert.deepEqual(body.context, { kitchenRevision: 7, today, ...override });
  assert.deepEqual(body.history, [{ role: "user", content: query }, { role: "assistant", content: answer }]);
  assert.ok(!JSON.stringify(body).includes(cookingSession.id), "session identity stays on the client");
  assert.deepEqual(body.refinements, []);
  for (const change of [
    { chefMealDate: "2026-12-15" }, { pinnedRecipe: recipes[1] },
    { cookingSession: { ...cookingSession, id: "session-two" } },
    { cookingSession: { ...cookingSession, method: "Oven" } },
    { override: { ...override, mealId: "replacement" } },
    { override: { ...override, recipeHash: "updated" } }, { override: undefined },
  ]) {
    const result = await buildChefRequest({ ...next, ...change });
    assert.equal(result.continuingDiscussion, false);
    assert.deepEqual(result.body.history, []);
  }
});

test("only assistant questions carry their original source step across a cooking step change", async () => {
  const recipe = { ...recipes[0], instructions: ["Rinse the rice.", "Cook until tender."] };
  const cookingSession = { id: "session-one", method: "Stovetop", recipe, instructions: recipe.instructions, step: 1 };
  const query = "It looks clear.";
  const request = { ...input, cookingSession, pinnedRecipe: recipe, query,
    override: await buildCookingContext(cookingSession, query, today) };
  const { cookingScope } = await buildChefRequest({
    ...request, query: "How long?", override: await buildCookingContext({ ...cookingSession, step: 0 }, "How long?", today),
  });
  const { body } = await buildChefRequest({ ...request, chefTurns: [
    { cookingScope, query: "What first?", answer: "Rinse the rice." },
    { cookingScope, query: "How long?", answer: "Is the water clear?" },
  ] });
  assert.equal(body.context.stepEvidenceId, "S2");
  const history = [
    { role: "user", content: "What first?" }, { role: "assistant", content: "Rinse the rice." },
    { role: "user", content: "How long?" }, { role: "assistant", content: "Is the water clear?", stepEvidenceId: "S1" },
  ];
  assert.deepEqual(body.history, history);
  assert.deepEqual(parseChefRequest(body).history, history);
  for (const stepEvidenceId of ["S0", "S01", "S1000", 1]) {
    assert.throws(() => parseChefRequest({ ...body, history: [{ ...history[3], stepEvidenceId }] }), /Invalid discussion source step/);
  }
  assert.throws(() => parseChefRequest({ ...body, history: [{ ...history[0], stepEvidenceId: "S1" }] }), /Invalid discussion source step/);
});

test("cooking step help keeps the session hashes and source step when the catalog and plan change", async () => {
  const recipe = { ...recipes[0], instructions: ["Rinse the rice.", "Cook until tender."] };
  const plannedMeal = createPlannedMeal("2026-12-14", recipe, true, { id: "original" });
  const replacement = createPlannedMeal(plannedMeal.date, recipes[1], true, { id: "replacement" });
  const query = "Explain this step";
  const override = await buildCookingContext({ recipe, instructions: recipe.instructions, step: 1, plannedMeal }, query, today);
  const { body } = await buildChefRequest({
    ...input, query, override, cookingSession: { id: "a", method: "Main", recipe }, meals: { [plannedMeal.date]: replacement },
  });
  assert.deepEqual(body.context, {
    kitchenRevision: 7, today, purpose: "cooking", targetDate: plannedMeal.date,
    recipeId: recipe.id, recipeHash: await chefRecipeHash(recipe),
    mealId: plannedMeal.id, mealDate: plannedMeal.date, mealHash: await chefMealHash(plannedMeal),
    stepEvidenceId: "S2", methodStep: { number: 2, evidenceId: "S2" },
  });
});

test("the cooking reply accepts split UTF-8 and ignores incomplete, malformed or extra tip frames", async () => {
  const { readChefStream } = await loader.import("app/lib/chef-reply.ts");
  const checked = { answer: "Stir for ½ minute.", sourceFacts: [{ evidenceId: "S1", fact: "Stir for ½ minute." }] };
  const tip = { cookingTip: "Sweep the edges of the pan." };
  const frame = JSON.stringify(checked) + "\n";
  const tail = JSON.stringify(tip) + "\n";
  const signal = new AbortController().signal;
  for (const suffix of [tail, "", tail.trim(), "{bad}\n", tail + tail, '{"tip":"draft"}\n']) {
    const data = new TextEncoder().encode(frame + suffix);
    const body = new ReadableStream({
      start(controller) {
        const half = data.indexOf(0xc2) + 1;
        controller.enqueue(data.slice(0, half));
        controller.enqueue(data.slice(half));
        controller.close();
      },
    });
    const seen = [];
    const result = await readChefStream(new Response(body), signal, answer => seen.push(answer));
    assert.deepEqual(seen, [checked]);
    assert.deepEqual(result, suffix === tail ? tip : {});
  }
  await assert.rejects(readChefStream(new Response(JSON.stringify({ ...checked, ...tip }) + "\n"), signal, assert.fail), /Invalid Chef answer/);
});
