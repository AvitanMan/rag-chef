import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "plan-chat-turn", externals: { "cloudflare:workers": "export const env = {};" } });
after(loader.dispose);
const { interpretPlanChatTurn } = await loader.import("app/lib/plan-chat-turn");
const { interpretChefPlanIntent, parseChefPlanIntent } = await loader.import("app/lib/chef-plan-intent");
const { createPlannedMeal } = await loader.import("app/lib/kitchen-state");
const week = "2026-11-23", friday = "2026-11-27";
const recipes = ["Salmon Bowl", "Tomato Rice", "Pea Pilaf"].map((title, index) => ({
  id: "recipe-" + index, title, servings: 2, ingredients: [{ name: "rice", measure: "200 g" }], instructions: ["Simmer for 10 minutes."],
  source: { name: "Test", url: "https://example.org/recipe" }, sourceUrl: "https://example.org/recipe", tags: [], image: null,
  cuisine: "Test", category: "Main",
}));
const meals = { [week]: createPlannedMeal(week, recipes[0]), [friday]: createPlannedMeal(friday, recipes[1]) };
const state = { schemaVersion: 2, migratedLegacy: true, meals, pantry: [{ id: "rice", name: "rice", measure: "300 g" }], shoppingChecked: {} };
const base = { week, today: week, revision: 3, recipes, state };
const noModel = () => assert.fail("Expected a deterministic, read-only turn");
const household = { mode: "local", userId: "local-user", householdId: "local-household", role: "owner", timezone: "UTC", assistantEnabled: true };
const ask = (query, options = {}, chef = noModel) => interpretPlanChatTurn({ ...base, query, ...options }, household, undefined, chef);

test("an offline rice conversation explains dinner demand, distinguishes bought from pantry, and revises the reviewed amount", async () => {
  const before = structuredClone(state);
  const { message } = await ask("Why do I need more rice?");
  for (const expected of ["400 g", "300 g", "100 g", "Salmon Bowl", "Tomato Rice"]) assert.ok(message.includes(expected), message);
  const purchase = await ask("I bought 100 g of rice");
  assert.deepEqual(purchase.actions, [{ kind: "purchase", name: "rice", measure: "100 g" }]);
  assert.deepEqual((await ask("Make it 75 g", { pendingActions: purchase.actions })).actions, [{ kind: "purchase", name: "rice", measure: "75 g" }]);
  assert.deepEqual((await ask("Check off rice")).actions, [{ kind: "check", name: "rice", bought: true }]);
  assert.deepEqual((await ask("Add 75 g of rice to the pantry")).actions, [{ kind: "pantry_add", name: "rice", measure: "75 g" }]);
  const question = await ask("I bought rice");
  assert.equal(question.kind, "clarification");
  const reply = await ask("75 g", { history: [{ role: "user", content: "I bought rice" }, { role: "assistant", content: question.message }] });
  assert.deepEqual(reply.actions, [{ kind: "purchase", name: "rice", measure: "75 g" }]);
  assert.deepEqual(state, before);
});

test("weekday references and revised suggestions resolve to the displayed week and ordered catalog choices", async () => {
  const ideas = await ask("Suggest dinners for Friday");
  assert.equal(ideas.recipeIds.length, 3);
  const selected = await ask("Use the second one on Friday", { recipeIds: ideas.recipeIds });
  assert.deepEqual(selected.actions, [{ kind: "place", date: friday, recipeId: ideas.recipeIds[1] }]);
  const changed = await ask("Make it for three", { pendingActions: selected.actions });
  assert.deepEqual(changed.actions, [{ ...selected.actions[0], portions: 3 }]);
  const why = await ask("Why that one?", { pendingActions: changed.actions, recipeIds: ideas.recipeIds });
  assert.equal(why.kind, "answer");
  assert.ok(why.message.includes(recipes.find(recipe => recipe.id === ideas.recipeIds[1]).title));
  const ambiguous = await ask("Why that one?", { recipeIds: ideas.recipeIds });
  assert.equal(ambiguous.kind, "clarification");
  assert.equal(ambiguous.clearProposal, false);
  const later = await ask("swap Monday with Friday and make Friday’s dinner for four");
  assert.deepEqual(later.actions, [{ kind: "swap", from: week, to: friday }, { kind: "resize", date: friday, portions: 4 }]);
  assert.deepEqual((await ask("Move Friday's dinner to Thursday")).actions, [{ kind: "move", from: friday, to: "2026-11-26" }]);
});

test("completing dinner previews stock deductions only after the cook asks", async () => {
  const proposal = await ask("Mark Friday's dinner cooked");
  assert.deepEqual(proposal.actions, [{ kind: "complete", date: friday, deductStock: false }]);
  const deduct = await ask("Deduct matching pantry stock for this dinner", { pendingActions: proposal.actions });
  assert.deepEqual(deduct.actions, [{ kind: "complete", date: friday, deductStock: true }]);
  assert.deepEqual((await ask("Mark cooked without deducting pantry stock", { pendingActions: deduct.actions })).actions, proposal.actions);
});

test("free-form edits use private model interpretation and still produce only recognized reviewable actions", async () => {
  const query = "Could we push the Friday meal back to Thursday?";
  async function chef(operation, envelope) {
    assert.equal(operation, "plan-intent");
    assert.deepEqual(envelope.household, household);
    const body = await interpretChefPlanIntent(parseChefPlanIntent(envelope.input), {
      async generate(request) {
        assert.equal(request.provider, "ollama");
        assert.equal(JSON.parse(request.userPrompt).request, query);
        return { kind: "edit", request: "move Friday's dinner to Thursday" };
      },
    });
    return Response.json(body);
  }
  assert.deepEqual((await ask(query, {}, chef)).actions, [{ kind: "move", from: friday, to: "2026-11-26" }]);
  assert.equal((await ask(query, {}, async () => Response.json({ kind: "edit", request: "delete the kitchen" }))).kind, "clarification");
  const fallback = await ask(query, {}, async () => Response.json({ error: { code: "provider_unavailable" } }, { status: 503 }));
  assert.equal(fallback.kind, "clarification");
  assert.deepEqual(fallback.manualViews, ["plan", "pantry", "shopping"]);
  assert.equal(fallback.clearProposal, false);
});

test("general questions use grounded Chef with saved meal context and source facts", async () => {
  const result = await ask("How long do I cook Friday’s dinner?", {}, async (operation, { input }) => {
    assert.equal(operation, "answer");
    assert.deepEqual([input.context.kitchenRevision, input.context.mealId, input.context.recipeId], [3, meals[friday].id, recipes[1].id]);
    return Response.json({
      answer: "Simmer for 10 minutes.", answerStatus: "answered", recommendations: [], recipes: [recipes[1]],
      sourceFacts: [{ recipeId: recipes[1].id, evidenceId: "S1", fact: "Simmer for 10 minutes." }],
      citations: [{ recipeId: recipes[1].id, title: recipes[1].title, sourceName: "Test" }], warnings: []
    });
  });
  assert.equal(result.kind, "answer");
  assert.match(result.message, /Tomato Rice \(Test\)/);
});

test("a cook can discuss one suggestion, keep its date, and switch to a different ordinal", async () => {
  const { recipeIds } = await ask("Suggest dinners for Friday");
  const { focusedRecipeId } = await ask("Why the second one?", { recipeIds });
  assert.equal(focusedRecipeId, recipeIds[1]);
  const selected = await ask("Use that one Friday", { recipeIds, focusedRecipeId });
  assert.deepEqual(selected.actions, [{ kind: "place", date: friday, recipeId: recipeIds[1] }]);
  const resized = await ask("Make it for three", { recipeIds, focusedRecipeId, pendingActions: selected.actions });
  assert.equal(resized.actions[0].portions, 3);
  const changed = await ask("Use the first one instead", { recipeIds, focusedRecipeId, pendingActions: resized.actions });
  assert.deepEqual(changed.actions, [{ kind: "place", date: friday, recipeId: recipeIds[0], portions: 3 }]);
});

test("a cook can explain Friday's second suggestion in their own words and keep that recipe through resizing", async () => {
  const ideas = await ask("Give me three dinner ideas for Friday");
  const { recipeIds, suggestionDate } = ideas;
  assert.equal(suggestionDate, friday);
  for (const wording of ["Why does the second one fit?", "Why the second one works?", "Why the second one?"]) {
    const answer = await ask(wording, { recipeIds, suggestionDate });
    assert.equal(answer.kind, "answer");
    assert.equal(answer.focusedRecipeId, recipeIds[1]);
    assert.ok(answer.message.includes(recipes.find(r => r.id === recipeIds[1]).title));
    assert.ok(answer.message.includes(friday));
    const selected = await ask("Use that one Friday", { recipeIds, suggestionDate, focusedRecipeId: answer.focusedRecipeId });
    const resized = await ask("Make it for three", { pendingActions: selected.actions });
    assert.deepEqual(resized.actions, [{ kind: "place", recipeId: recipeIds[1], date: friday, portions: 3 }]);
  }
  await ask("How long would the second one take?", { recipeIds, suggestionDate }, async (operation, { input }) => {
    assert.equal(operation, "answer");
    assert.equal(input.context.targetDate, friday);
    assert.equal(input.context.recipeId, recipeIds[1]);
    return Response.json({ answerStatus: "answered", answer: "Simmer for ten minutes.", recommendations: [], sourceFacts: [], warnings: [] });
  });
});

test("explaining Friday's reviewed dinner uses its three servings and the proposed rice purchase", async () => {
  const context = { recipeIds: recipes.map(recipe => recipe.id), focusedRecipeId: recipes[2].id, suggestionDate: friday };
  const chosen = await ask("Use that one Friday", context);
  const resized = await ask("Make it for three", { ...context, pendingActions: chosen.actions });
  const purchase = await ask("Also I bought 75 g of rice", { ...context, pendingActions: resized.actions });
  const pendingActions = purchase.actions;
  assert.deepEqual(pendingActions, [
    { kind: "place", date: friday, recipeId: recipes[2].id, portions: 3 },
    { kind: "purchase", name: "rice", measure: "75 g" },
  ]);
  const before = structuredClone({ state, pendingActions });
  const answer = await ask("Why that one?", { ...context, pendingActions, pendingSeed: "friday-preview",
    pendingOccurredAt: week + "T12:00:00.000Z" });
  assert.equal(answer.kind, "answer");
  assert.equal(answer.focusedRecipeId, recipes[2].id);
  // Monday reserves 200 g. Friday needs 300 g and has 175 g left after the proposed purchase.
  assert.match(answer.message, /rice 125 g/i);
  assert.equal(answer.actions, undefined);
  assert.deepEqual({ state, pendingActions }, before);
});

test("an explanation follows the reviewed dinner through a swap with the same recipe at a different yield", async () => {
  const saturday = "2026-11-28", pilaf = recipes[2];
  const kitchen = structuredClone(state);
  kitchen.meals[saturday] = createPlannedMeal(saturday, pilaf);
  const context = { state: kitchen, focusedRecipeId: pilaf.id, suggestionDate: friday, pendingActions: [
    { kind: "place", date: friday, recipeId: pilaf.id, portions: 3 },
    { kind: "swap", from: friday, to: saturday },
  ] };
  const moved = await ask("Why that one?", context);
  assert.ok(moved.message.includes(saturday), moved.message);
  assert.match(moved.message, /rice 300 g/i);
  const other = await ask("Why that one for Friday?", context);
  assert.ok(other.message.includes(friday), other.message);
  assert.match(other.message, /rice 200 g/i);
});

test("a saved Friday dinner's ingredient override does not carry over to another suggestion", async () => {
  const saved = structuredClone(state);
  saved.meals[friday].servings = 3;
  saved.meals[friday].ingredientOverrides = { "0": "450 g" };
  const before = structuredClone(saved);
  const context = { state: saved, focusedRecipeId: recipes[1].id, suggestionDate: friday, recipeIds: recipes.map(recipe => recipe.id) };
  const chosen = await ask("Why that one?", context);
  assert.equal(chosen.kind, "answer");
  assert.equal(chosen.focusedRecipeId, recipes[1].id);
  assert.match(chosen.message, /rice 350 g/i);
  const alternative = await ask("Why the third one?", context);
  assert.equal(alternative.focusedRecipeId, recipes[2].id);
  assert.match(alternative.message, /rice 100 g/i);
  assert.deepEqual(saved, before);
});

test("a resumed thread follows the applied dinner while named days and ordinals still address the Friday suggestions", async () => {
  const saturday = "2026-11-28", sunday = "2026-11-29";
  const saved = structuredClone(state);
  const selected = { ...createPlannedMeal(saturday, recipes[1]), servings: 3 };
  saved.meals[saturday] = selected;
  const before = structuredClone(saved);
  const context = { state: saved, recipeIds: recipes.map(recipe => recipe.id), suggestionDate: friday,
    focusedRecipeId: selected.recipeId, focusedMealId: selected.id };

  const resumed = await ask("Why that one?", context);
  assert.ok(resumed.message.includes(saturday), resumed.message);
  assert.match(resumed.message, /rice 300 g/i);
  for (const [query, mealId] of [["Why the second one?", null], ["Why that one for Friday?", saved.meals[friday].id]]) {
    const fridayAnswer = await ask(query, context);
    assert.ok(fridayAnswer.message.includes(friday), fridayAnswer.message);
    assert.match(fridayAnswer.message, /rice 200 g/i);
    assert.equal(fridayAnswer.focusedMealId, mealId);
  }
  await ask("How long would that one take?", context, async (operation, { input }) => {
    assert.equal(operation, "answer");
    assert.equal(input.context.recipeId, selected.recipeId);
    assert.deepEqual([input.context.targetDate, input.context.mealDate, input.context.mealId], [saturday, saturday, selected.id]);
    return Response.json({ answerStatus: "answered", answer: "Simmer for ten minutes.", recommendations: [], sourceFacts: [], warnings: [] });
  });
  assert.deepEqual(saved, before);

  const changed = structuredClone(saved);
  changed.meals[saturday] = createPlannedMeal(saturday, recipes[1]);
  changed.meals[sunday] = { ...selected, date: sunday };
  const moved = await ask("Why that one?", { ...context, state: changed });
  assert.ok(moved.message.includes(sunday), moved.message);
  assert.match(moved.message, /rice 300 g/i);
  const resize = await ask("Make it for four", { ...context, state: changed });
  assert.deepEqual(resize.actions, [{ kind: "resize", date: sunday, portions: 4 }]);
  delete changed.meals[sunday];
  for (const query of ["Why that one?", "Make it for four"]) {
    const removed = await ask(query, { ...context, state: changed });
    assert.equal(removed.kind, "clarification");
    assert.equal(removed.actions, undefined);
  }
});

test("an older thread asks which saved dinner to explain or resize, then resumes the request on that day", async () => {
  const saturday = "2026-11-28", tomato = recipes[1];
  const kitchen = structuredClone(state);
  kitchen.meals[saturday] = { ...createPlannedMeal(saturday, tomato), servings: 3 };
  const before = structuredClone(kitchen);
  const legacy = { state: kitchen, focusedRecipeId: tomato.id, suggestionDate: friday, recipeIds: recipes.map(recipe => recipe.id) };
  const why = "Why that one?", resize = "Make it for four";
  for (const request of [why, resize]) {
    const question = await ask(request, legacy);
    assert.equal(question.kind, "clarification", question.message);
    assert.equal(question.actions, undefined);
    assert.deepEqual(question.clarification, { kind: "saved_dinner_day", recipeId: tomato.id, request });
    const answered = await ask("Saturday", { ...legacy, clarification: question.clarification });
    assert.equal(answered.focusedMealId, kitchen.meals[saturday].id);
    if (request === why) {
      assert.equal(answered.kind, "answer");
      assert.ok(answered.message.includes(saturday), answered.message);
      assert.match(answered.message, /rice 300 g/i);
    } else {
      assert.deepEqual(answered.actions, [{ kind: "resize", date: saturday, portions: 4 }]);
      const changed = structuredClone(kitchen);
      changed.meals[saturday] = createPlannedMeal(saturday, recipes[2]);
      const replaced = await ask("Saturday", { ...legacy, state: changed, clarification: question.clarification });
      assert.equal(replaced.kind, "clarification");
      assert.equal(replaced.actions, undefined);
    }
  }
  for (const answer of [await ask(why, { ...legacy, focusedMealId: null }), await ask("Why the second one?", legacy)]) {
    assert.equal(answer.kind, "answer");
    assert.ok(answer.message.includes(friday), answer.message);
    assert.match(answer.message, /rice 200 g/i);
  }
  const onlySaturday = structuredClone(kitchen);
  delete onlySaturday.meals[friday];
  const conflictingDate = await ask(why, { ...legacy, state: onlySaturday });
  assert.equal(conflictingDate.kind, "clarification");
  assert.match(conflictingDate.message, /Saturday \(3 servings\)/);
  const time = await ask("How long would that one take?", legacy);
  assert.equal(time.kind, "clarification");
  const duration = await ask("Saturday", { ...legacy, clarification: time.clarification }, async (operation, { input }) => {
    assert.equal(operation, "answer");
    assert.deepEqual([input.context.mealDate, input.context.mealId], [saturday, kitchen.meals[saturday].id]);
    assert.equal(input.query, "How long would that one take?");
    return Response.json({ answerStatus: "answered", answer: "Simmer for ten minutes.", recommendations: [], sourceFacts: [], warnings: [] });
  });
  assert.match(duration.message, /ten minutes/);
  assert.deepEqual(kitchen, before);
});

test("a dinner locked since the review returns a clarification for either kind of follow-up question", async () => {
  const locked = structuredClone(state);
  locked.meals[friday].locked = true;
  const context = { state: locked, focusedRecipeId: recipes[1].id, focusedMealId: locked.meals[friday].id,
    pendingActions: [{ kind: "resize", date: friday, portions: 4 }] };
  for (const query of ["Why that one for Friday?", "How long would that one take?"]) {
    const answer = await ask(query, context);
    assert.equal(answer.kind, "clarification");
    assert.equal(answer.clearProposal, false);
    assert.match(answer.message, /locked/i);
  }
});

test("an unresolved placement cannot resize the saved dinner; an ordinal completes the original placement", async () => {
  const { recipeIds, suggestionDate } = await ask("Suggest dinners for Friday");
  const unresolved = await ask("Use that one Friday", { recipeIds, suggestionDate });
  assert.equal(unresolved.kind, "clarification");
  const context = { recipeIds, suggestionDate, clarification: unresolved.clarification };
  const resize = await ask("Make it for three", context);
  assert.equal(resize.kind, "clarification");
  assert.equal(resize.actions, undefined);
  assert.equal(resize.clearProposal, false);
  assert.deepEqual(resize.clarification, { kind: "placement_recipe", date: friday });
  const legacy = await ask("Make it for three", { recipeIds, history: [
    { role: "user", content: "Use that one Friday" }, { role: "assistant", content: unresolved.message },
  ] });
  assert.equal(legacy.kind, "clarification");
  const placed = await ask("The second one", context);
  assert.deepEqual(placed.actions, [{ kind: "place", recipeId: recipeIds[1], date: friday }]);
  const explicit = await ask("Make Friday’s dinner for three", context);
  assert.deepEqual(explicit.actions, [{ kind: "resize", date: friday, portions: 3 }]);
});

test("compound placements advance recipe focus through each clause and retain it after a pantry edit", async () => {
  const { recipeIds } = await ask("Suggest dinners for Friday");
  const result = await ask("Use the second one Friday and put that one Saturday and add 75 g of rice", {
    recipeIds, focusedRecipeId: recipeIds[0],
  });
  assert.deepEqual(result.actions, [
    { kind: "place", date: friday, recipeId: recipeIds[1] },
    { kind: "place", date: "2026-11-28", recipeId: recipeIds[1] },
    { kind: "pantry_add", name: "rice", measure: "75 g" },
  ]);
  assert.equal(result.focusedRecipeId, recipeIds[1]);
});

test("clarifying an added purchase appends one receipt action to the dinner proposal", async () => {
  const moved = await ask("Move Friday to Thursday");
  const question = await ask("Also I bought rice", { pendingActions: moved.actions });
  assert.equal(question.kind, "clarification");
  assert.equal(question.clearProposal, false);
  const answer = await ask("75 g", { pendingActions: moved.actions, clarification: question.clarification });
  const purchase = { kind: "purchase", name: "rice", measure: "75 g" };
  assert.deepEqual(answer.actions, [...moved.actions, purchase]);
  const different = await ask("I bought rice", { pendingActions: moved.actions });
  const replacement = await ask("75 g", { pendingActions: moved.actions, clarification: different.clarification });
  assert.deepEqual(replacement.actions, [purchase]);
});

test("a checked row is identified as Bought while a purchase still awaits pantry review", async () => {
  const { shoppingForWeek } = await loader.import("app/lib/shopping-purchases");
  const rice = shoppingForWeek(state, week, week)[0];
  const answer = await ask("Why do I need more rice?", { state: { ...state, shoppingChecked: { [rice.key]: true } } });
  assert.match(answer.message, /100 g marked Bought/);
  assert.match(answer.message, /300 g covered by pantry/);
  assert.doesNotMatch(answer.message, /100 g to buy/);
});

test("completion opt-in edits the named dinner in a combined proposal", async () => {
  const actions = [{ kind: "complete", date: week }, { kind: "complete", date: friday }];
  const checked = await ask("Deduct matching pantry stock for the dinner on " + week, { pendingActions: actions });
  assert.deepEqual(checked.actions, [{ ...actions[0], deductStock: true }, actions[1]]);
  const unchecked = await ask("Mark the dinner on " + week + " cooked without deducting pantry stock", { pendingActions: checked.actions });
  assert.deepEqual(unchecked.actions, [{ ...actions[0], deductStock: false }, actions[1]]);
});

test("the interpreter revises an amount offline and sends only necessary proposal details for model-assisted refinements", async () => {
  const purchase = { kind: "purchase", name: "rice", measure: "200 g", itemKey: "internal-key" };
  const half = await ask("Let’s only get half of that rice", { pendingActions: [purchase] });
  assert.deepEqual(half.actions, [{ ...purchase, measure: "100 g" }]);
  const alternative = await ask("I reckon a quarter would do", { pendingActions: [purchase] }, async (operation, envelope) => {
    assert.equal(operation, "plan-intent");
    assert.deepEqual(envelope.input, { task: "purchase_quantity", name: "rice", query: "I reckon a quarter would do", model: undefined });
    return Response.json({ intent: "revise" });
  });
  assert.deepEqual(alternative.actions, [{ ...purchase, measure: "50 g" }]);
});

test("a follow-up can add a second operation to a pending move or resize its destination in the same request", async () => {
  const move = {kind:"move",from:friday,to:"2026-11-26"};
  const resize = {kind:"resize",date:move.to,portions:3};
  assert.deepEqual((await ask("Make it for three",{pendingActions:[move]})).actions,[move,resize]);
  assert.deepEqual((await ask("Move Friday to Thursday and make it for three")).actions,[move,resize]);
  assert.deepEqual((await ask("Also add 75 g of rice",{pendingActions:[move]})).actions,[move,{kind:"pantry_add",name:"rice",measure:"75 g"}]);
});

test("hypothetical rescheduling and pending purchase questions calculate read-only answers", async () => {
  const before = structuredClone(state);
  const hypothetical = await ask("If we had to reschedule Monday's dinner to Thursday, what would happen?");
  assert.equal(hypothetical.kind,"answer");
  for(const value of ["Salmon Bowl",week,"2026-11-26","shopping quantities stay the same"]) assert.ok(hypothetical.message.includes(value));
  assert.equal(hypothetical.actions,undefined);
  const proposal = [{kind:"purchase",name:"rice",measure:"75 g"}];
  const after = await ask("What would I need to buy after that?", {pendingActions:proposal});
  assert.equal(after.kind,"answer");
  assert.match(after.message,/rice: 100 g → 25 g/);
  assert.match(after.message,/To buy after Apply: rice 25 g/i);
  for (const [condition, expected] of [
    ["If I apply this purchase and make Friday’s dinner for three", "125 g"],
    ["If I make Friday’s dinner for three and apply this purchase", "125 g"],
    ["If I make Friday’s dinner for three", "200 g"],
    ["If I don’t apply this purchase and make Friday’s dinner for three", "200 g"],
  ]) {
    const result = await ask(condition + ", how much rice will I need to buy?", { pendingActions: proposal });
    assert.equal(result.kind, "answer");
    assert.ok(result.message.includes("rice: 100 g → " + expected), result.message);
    assert.ok(result.message.includes("To buy in this scenario: rice " + expected), result.message);
    assert.equal(result.actions, undefined);
  }
  assert.deepEqual(proposal, [{ kind: "purchase", name: "rice", measure: "75 g" }]);
  assert.deepEqual(state,before);
  const unclear = await ask("What if I moved dinner to Thursday?",{pendingActions:proposal});
  assert.equal(unclear.kind,"clarification");
  assert.equal(unclear.clearProposal,false);
});

test("a single pending purchase changes only the requested weekly shopping comparison", async t => {
  const pendingActions = [{ kind: "purchase", name: "rice", measure: "75 g" }];
  const before = structuredClone({ state, pendingActions });
  const withPurchase = "To buy after Apply: rice 25 g.";
  const withoutPurchase = "To buy without applying the purchase: rice 100 g.";
  for (const [message, withExpected, withoutExpected] of [
    ["What would I still need to buy if I apply this purchase?", true, false],
    ["What would I still need to buy if I skip this purchase?", false, true],
    ["What would I still need to buy with and without applying this purchase?", true, true],
    ["The shop charged me for the rice but left it out of the bag. How much rice do I still need to pick up?", false, true],
    ["The rice will arrive the day after both dinners. What amount of rice do I need to buy in time to cook them?", false, true],
    ["Once I accept the rice receipt, how many grams will I still need for the two dinners?", true, false],
    ["I can still accept that rice purchase or turn it down. While I’m deciding, what rice shortage should I plan for?", true, true],
    ["The rice was missing from my bag. How much should we buy?", false, true],
    ["Our rice won't arrive until after the meals. How much do we need to pick up?", false, true],
    ["After we approve that rice receipt, how much rice is left to buy?", true, false],
    ["I'm still deciding about the rice purchase. What shortfall should we plan for?", true, true],
    ["The rice might arrive after dinner. How much should we pick up?", true, true],
    ["What should we buy if we skip the rice purchase?", false, true],
    ["What would I still need to buy without applying the pending purchase?", false, true],
    ["How much rice should I buy if I don’t apply this purchase?", false, true],
    ["If I skip this purchase, how much do I still need?", false, true],
    ["If I don’t apply this purchase, how much rice will I still need?", false, true],
    ["I won't apply the purchase. How much rice should I buy after that?", false, true],
    ["If I leave the purchase pending, how much rice will I need to buy after that?", true, true],
    ["If the rice from that order never arrives, how much would I need to pick up for those dinners?", true, true],
    ["That pending purchase could go either way. How much rice will the list show?", true, true],
    ["I’m on the fence about the rice purchase. What single amount should I put on my shopping list?", true, true],
    ["What will I need to buy if we apply the purchase or skip it?", true, true],
    ["How much rice should I buy with and without applying the purchase?", true, true],
    ["What would I still need to buy if I don’t skip it?", true, true],
    ["What would I still need to buy without skipping the purchase?", true, true],
  ]) {
    await t.test(message, async () => {
      const response = await ask(message, { pendingActions });
      assert.equal(response.kind, "answer");
      assert.equal(response.message.includes(withPurchase), withExpected, response.message);
      assert.equal(response.message.includes(withoutPurchase), withoutExpected, response.message);
      assert.equal(response.clearProposal, undefined);
      assert.equal(response.awaitingCorrection, undefined);
      assert.equal(response.actions, undefined);
    });
  }
  const saved = await ask("What do I need to buy this week?", { pendingActions });
  assert.match(saved.message, /rice: 100 g to buy/);
  assert.doesNotMatch(saved.message, /25 g/);
  assert.deepEqual({ state, pendingActions }, before);
});

test("partial delivery questions compare the saved week, the delivery and the full purchase offline", async () => {
  const { shoppingForWeek } = await loader.import("app/lib/shopping-purchases");
  const [rice] = shoppingForWeek(state, week, week);
  const purchase = { kind: "purchase", name: "rice", measure: "75 g", itemKey: rice.key };
  const pendingActions = [purchase];
  const before = structuredClone({ state, pendingActions });
  for (const query of [
    "What if only 30 g is delivered?",
    "If only 30 g of the 75 g of rice arrives, how much rice should we buy?",
    "If only 30 g of the 75 g rice order arrives, how much will I still need?",
    "What if 30 g is delivered instead of the full 75 g?",
    "How much rice do I still need if they only deliver 30 grams?",
    "They delivered just 30 g of rice. What do I need to buy?",
    "Compare no delivery, 30 g and 75 g.",
  ]) {
    const result = await ask(query, { pendingActions });
    assert.equal(result.kind, "answer", query);
    assert.match(result.message, /With no delivery, you still need 100 g of rice/);
    assert.match(result.message, /If 30 (?:g|grams) arrives, you still need 70 g of rice/);
    assert.match(result.message, /If the full 75 g arrives, you still need 25 g of rice/);
    assert.equal(result.actions, undefined);
    assert.ok(!result.clearProposal && !result.awaitingCorrection);
  }
  for (const query of ["What if no rice is delivered?", "What if the full purchase arrives?", "What if 75 g arrives?"]) {
    const reply = await ask(query, { pendingActions });
    assert.match(reply.message, /100 g of rice[\s\S]*25 g of rice/);
    assert.equal(reply.actions, undefined);
  }
  for (const query of ["Change the purchase to 30 g", "Please correct the rice purchase to 30 g", "Make it 30 g"]) {
    const revised = await ask(query, { pendingActions });
    assert.deepEqual(revised.actions, [{ ...purchase, measure: "30 g" }], query);
  }
  assert.deepEqual({ state, pendingActions }, before);
});

test("delivery questions never guess a purchase or mix incompatible measures", async () => {
  const { answeredTurn } = await loader.import("app/lib/plan-chat-thread");
  const rice = { kind: "purchase", name: "rice", measure: "75 g" };
  const lentils = { kind: "purchase", name: "lentils", measure: "50 g" };
  const pendingActions = [rice, lentils];
  const monday = createPlannedMeal(week, { ...recipes[0], ingredients: [...recipes[0].ingredients, { name: "lentils", measure: "150 g" }] });
  const context = { state: { ...state, meals: { ...meals, [week]: monday } }, pendingActions };
  const before = structuredClone(context);
  const proposal = { commandId: "review-id", review: { week, digest: "two-items", actions: pendingActions } };
  const unresolved = await ask("Change the purchase to 30 g", context);
  assert.equal(unresolved.awaitingCorrection, true);
  for (const message of ["What if only 30 g is delivered?", "What if only part of it arrives?"]) {
    const reply = await ask(message, context);
    assert.equal(reply.kind, "clarification", message);
    assert.match(reply.message, /which ingredient/i);
    assert.equal(reply.clearProposal, false);
    assert.equal(reply.awaitingCorrection, undefined);
    assert.equal(reply.actions, undefined);
    for (const awaitingCorrection of [undefined, unresolved.awaitingCorrection]) {
      const original = { messages: [], proposal, awaitingCorrection };
      const { thread } = answeredTurn(original, message, false, reply, () => assert.fail("A question must keep the command ID"));
      assert.deepEqual(thread.proposal, proposal);
      assert.equal(thread.awaitingCorrection, awaitingCorrection);
    }
  }
  const named = await ask("What if only 30 g of rice arrives?", context);
  assert.match(named.message, /70 g of rice/);
  const revised = await ask("Change the rice purchase to 30 g", context);
  assert.deepEqual(revised.actions, [{ ...rice, measure: "30 g" }, lentils]);
  for (const message of [
    "Change the purchase to 30 g?",
    "Make it 30 g?",
    "If 30 g of lentils arrives, how much rice should I buy?",
    "What if only 30 ml of rice is delivered?",
    "What if 30 g arrives after both dinners?",
    "What if they deliver 30 g or 50 g?",
  ]) {
    const reply = await ask(message, { pendingActions: [rice] });
    assert.equal(reply.kind, "clarification", message);
    assert.equal(reply.clearProposal, false);
    assert.equal(reply.awaitingCorrection, undefined);
    assert.equal(reply.actions, undefined);
    assert.doesNotMatch(reply.message, /70 g/);
  }
  assert.deepEqual(context, before);
});

test("a shopping scenario about another change cannot silently apply the pending rice purchase", async () => {
  const pendingActions = [{ kind: "purchase", name: "rice", measure: "75 g" }];
  for (const message of [
    "If I skip this purchase and remove Friday’s dinner, how much rice should I buy?",
    "If I skip this dinner, how much rice should I buy?",
    "If I apply this coupon, how much rice should I buy?",
    "If I accept the lentil purchase, how much rice should I buy?",
    "Once I accept the lentil receipt, how much rice will I need for them?",
    "The lentils were missing from my bag. How much rice should I buy?",
    "The lentils will arrive after both dinners. How much rice do I need to buy for them?",
  ]) {
    const result = await ask(message, { pendingActions });
    assert.equal(result.kind, "clarification", message);
    assert.equal(result.clearProposal, false);
    assert.doesNotMatch(result.message, /100 g|25 g/);
  }
  const result = await ask("If I skip this purchase, what can I cook with the rice I buy?", { pendingActions }, async operation => {
    assert.equal(operation, "answer");
    return Response.json({ answerStatus: "answered", answer: "Try tomato rice.", recommendations: [], sourceFacts: [], warnings: [] });
  });
  assert.equal(result.message, "Try tomato rice.");
  assert.equal(result.actions, undefined);
});

test("saved-only shopping shortcuts keep conditions intact and comparisons omit checked rows", async () => {
  const { directShortageQuestion } = await loader.import("app/lib/plan-chat-shopping");
  assert.equal(directShortageQuestion("How much rice should I buy without applying it?"), undefined);
  assert.deepEqual(directShortageQuestion("How much rice should I buy?"), { all: false, name: "rice" });
  const { shoppingForWeek } = await loader.import("app/lib/shopping-purchases");
  const [rice] = shoppingForWeek(state, week, week);
  const response = await ask("What would I need to buy if I skip this purchase?", {
    state: { ...state, shoppingChecked: { [rice.key]: true } },
    pendingActions: [{ kind: "purchase", name: "rice", measure: "75 g" }],
  });
  assert.equal(response.message, "To buy without applying the purchase: nothing left unchecked.");
});

test("the private Plan interpreter validates a request before model admission and rechecks its household before releasing output", async () => {
  const { createChefWorker } = await loader.import("worker/chef");
  const { HouseholdAuthError } = await loader.import("app/lib/household");
  let checks = 0, admitted = 0, interpreted = 0, revoked = false;
  const worker = createChefWorker({
    validateContext: async context => { checks++; if (revoked) throw new HouseholdAuthError("MEMBERSHIP_CHANGED","Refresh",403); return context; },
    authorizeUsage: async () => { admitted++; },
    planIntent: async () => { interpreted++; revoked = true; return {kind:"edit",request:"remove Friday's dinner"}; },
  });
  function rpc(input) {
    return worker.fetch(new Request("https://chef.internal/plan-intent",{method:"POST",body:JSON.stringify({
      version:1,scope:{hosted:false,sourceIds:[]},household,input,
    })}),{});
  }
  const bad = await rpc({query:"x".repeat(1001)});
  assert.equal(bad.status,400);
  assert.equal(admitted,0);
  const result = await rpc({query:"Could you help?",provider:"ollama",week,today:week,history:[],suggestions:[],pending:[],dinners:[]});
  assert.equal(result.status,403);
  assert.deepEqual([checks,admitted,interpreted],[4,1,1]);
  assert.equal((await result.json()).request,undefined);
});
