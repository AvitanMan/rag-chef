import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "chef-question-plan" });
after(loader.dispose);
const { recipeQuestionParts, partialRecipeAnswer } = await loader.import("app/lib/chef-question-plan");
const recipe = { id: "bake", ingredients: [{ name: "any small pasta", measure: "400 g" }, { name: "milk", measure: "200 ml" }], instructions: ["Bake at 200°C for 30 minutes until firm."], servings: 4 };

test("question splitting preserves ingredient lists and separates actual requests", () => {
  assert.deepEqual(recipeQuestionParts("For Test rice 0, how many calories?"), ["For Test rice 0, how many calories?"]);
  assert.deepEqual(recipeQuestionParts("How much pasta and milk do I need?"), ["How much pasta and milk do I need?"]);
  assert.deepEqual(recipeQuestionParts("How many calories per serving, and how long does it bake?"), ["How many calories per serving", "how long does it bake?"]);
  assert.deepEqual(recipeQuestionParts("Why rinse rice, why add sugar?"), ["Why rinse rice", "why add sugar?"]);
  assert.deepEqual(recipeQuestionParts("What is total time; how much pasta does the original recipe use?"), ["What is total time", "how much pasta does the original recipe use?"]);
});
test("missing nutrition keeps a known baking time without inventing a total", () => {
  const out = partialRecipeAnswer(recipe, "How many calories per serving, and how long does it bake?");
  assert.equal(out.answerStatus, "answered"); assert.equal(out.remainingQuery, "");
  assert.match(out.answer, /does not state.*nutrition/); assert.ok(out.answer.includes(recipe.instructions[0]));
  assert.deepEqual(out.evidenceIds, ["S1"]); assert.doesNotMatch(out.answer, /total.*30/);
});
test("missing total time keeps an exact original quantity", () => {
  const out = partialRecipeAnswer(recipe, "What is the total time, and how much pasta does the original recipe use?");
  assert.equal(out.answerStatus, "answered"); assert.equal(out.remainingQuery, "");
  assert.match(out.answer, /does not establish a total/); assert.match(out.answer, /400 g any small pasta/);
  assert.deepEqual(out.evidenceIds, ["I1"]);
  const unknown = partialRecipeAnswer(recipe, "What is the total time, and how many calories per serving?");
  assert.equal(unknown.answerStatus, "unsupported"); assert.deepEqual(unknown.evidenceIds, []);
});
test("saved quantities in partial answers keep final overrides and label their basis", () => {
  const meal = { recipeId: recipe.id, recipe, baseServings: 4, servings: 2, batches: 1, ingredientOverrides: { "1": "80 ml" } };
  const out = partialRecipeAnswer(recipe, "How many calories per serving, and how much milk do I need?", undefined, meal);
  assert.match(out.answer, /2 servings.*80 ml/); assert.doesNotMatch(out.answer, /200 ml/);
  assert.equal(out.planningFacts[0].basis, "saved_override"); assert.equal(out.planningFacts[0].measure, "80 ml");
  const original = partialRecipeAnswer(recipe, "How many calories per serving, and how much milk does the original recipe use?", undefined, meal);
  assert.match(original.answer, /Original recipe ingredient: 200 ml milk/);
});
test("ambiguous step timing remains a separate query instead of guessing a source step", () => {
  const out = partialRecipeAnswer({ ...recipe, instructions: ["Boil water for 2 minutes.", "Boil beans for 10 minutes."] }, "How many calories per serving, and how long do I boil it?");
  assert.equal(out.remainingQuery, "how long do I boil it?"); assert.deepEqual(out.evidenceIds, []);
});
test("partial answers preserve the requested ingredient and focused step", () => {
  const source = { ...recipe, ingredients: [...recipe.ingredients, { name: "sugar", measure: "1 tsp" }], instructions: ["Boil pasta for 10 minutes.", "Add the milk.", "Add sugar.", "Add sugar to balance acidity."] };
  const named = partialRecipeAnswer(source, "How many calories per serving, and how long should I boil the milk?");
  assert.equal(named.remainingQuery, "how long should I boil the milk?"); assert.deepEqual(named.evidenceIds, []);
  const focused = partialRecipeAnswer(source, "How many calories per serving, and how long do I boil it?", undefined, undefined, { evidenceId: "S2", number: 2, text: source.instructions[1] });
  assert.equal(focused.remainingQuery, "how long do I boil it?"); assert.deepEqual(focused.evidenceIds, []);
  const purpose = partialRecipeAnswer(source, "How many calories per serving, and what is sugar used for in this step?", undefined, undefined, { evidenceId: "S3", number: 3, text: source.instructions[2] });
  assert.equal(purpose.remainingQuery, "what is sugar used for in this step?"); assert.deepEqual(purpose.evidenceIds, []);
});
test("an untimed baking direction followed by a timed rest explains which action the source times", () => {
  for (const [instructions, evidenceIds] of [
    [["Bake at 200°C. Rest for 10 minutes."], ["S1"]],
    [["Bake at 200°C, rest for 10 minutes."], ["S1"]],
    [["Bake until golden. Rest for 10 minutes."], ["S1"]],
    [["Bake until golden, then rest for 10 minutes."], ["S1"]],
    [["Oven method", "Bake at 200°C.", "Rest for 10 minutes."], ["S2", "S3"]],
    [["Mix the ingredients.", "Spread them in the pan.", "Bake at 200°C until golden.", "Rest for 10 minutes."], ["S3", "S4"]],
  ]) {
    const source = { ...recipe, instructions };
    for (const query of ["How long does it bake?", "How many calories per serving, and how long does it bake?"]) {
      const out = partialRecipeAnswer(source, query);
      assert.ok(out, `${instructions.join(" ")} — ${query}`);
      assert.equal(out.remainingQuery, "");
      assert.equal(out.answerStatus, "unsupported");
      assert.deepEqual(out.evidenceIds, evidenceIds);
      assert.match(out.answer, /bak(?:e|ing)/i);
      assert.match(out.answer, /\b(?:no|not|unknown|unstated|unspecified)\b|n['’]t\b/i);
      assert.match(out.answer, /\brest(?:ing)?\b[^.!?\n]*10\s*minutes?|10\s*minutes?[^.!?\n]*\brest(?:ing)?\b/i);
      assert.doesNotMatch(out.answer, /bak(?:e|ing)\s+for\s+10\s*minutes?/i);
      if (query.includes("calories")) assert.match(out.answer, /does not state.*nutrition/i);
    }
  }
});

test("other evidence or a more complex baking instruction keeps the baking-time question open", () => {
  const steps = ["Bake at 200°C.", "Rest for 10 minutes."];
  for (const source of [
    { ...recipe, instructions: steps, sourceNotes: ["Baking time is 25 minutes."] },
    { ...recipe, instructions: ["Oven method", ...steps, "Air fryer method", "Air fry for 15 minutes."] },
    { ...recipe, instructions: [steps[0], "Leave in the oven for 25 minutes.", steps[1]] },
    { ...recipe, instructions: ["Bake half an hour.", steps[1]] },
  ]) {
    const out = partialRecipeAnswer(source, "How many calories per serving, and how long does it bake?");
    assert.equal(out.remainingQuery, "how long does it bake?");
    assert.deepEqual(out.evidenceIds, []);
    assert.match(out.answer, /does not state.*nutrition/i);
    assert.doesNotMatch(out.answer, /bak(?:e|ing)|resting/i);
  }
});

test("partial timing does not borrow another action's duration or a negated duration", () => {
  for (const text of [
    "Bake the rolls, let them rest on a rack, for 10 minutes.",
    "Bake the rolls, covering them with foil for 10 minutes, until golden.",
    "Bake for 2 servings, rest for 10 minutes.",
    "If the crust is pale, bake for 10 minutes.",
    "Bake and rest for 10 minutes.",
    "Do not bake for 10 minutes.",
  ]) {
    const out = partialRecipeAnswer({ ...recipe, instructions: [text] }, "How many calories per serving, and how long does it bake?");
    assert.equal(out.remainingQuery, "how long does it bake?", text); assert.deepEqual(out.evidenceIds, [], text);
  }
});

test("partial timing keeps a stated bake duration with a qualifier or later rest", () => {
  for (const text of [
    "Bake for 30 minutes, then rest for 10 minutes.",
    "Bake, uncovered, for 25–30 minutes.",
    "Bake the rolls, seam side down, for 25 minutes.",
    "Bake, loosely covered with foil, for 25 minutes.",
    "Bake at 200°C, for 30 minutes.",
  ]) {
    const out = partialRecipeAnswer({ ...recipe, instructions: [text] }, "How many calories per serving, and how long does it bake?");
    assert.equal(out.remainingQuery, "", text);
    assert.equal(out.answerStatus, "answered", text);
    assert.ok(out.answer.includes(text), text);
    assert.deepEqual(out.evidenceIds, ["S1"], text);
  }
});

test("short timing references require an immediate named question and one matching action", async () => {
  const { focusedCookingFact } = await loader.import("app/lib/chef-question-plan");
  const ask = (text, history) => focusedCookingFact({ evidenceId: "S4", number: 2, text }, "And for how long?", history);
  const history = [{ role: "user", content: "What do I do with the sauce?" }, { role: "assistant", content: "Simmer for 20 minutes." }];
  const current = "Simmer the sauce for 8–10 minutes.";
  assert.equal(ask(current, history).answer, "Simmer for 8–10 minutes.");
  const withRest = { evidenceId: "S4", number: 2, text: "Simmer the sauce for 8–10 minutes, then let it rest for 5 minutes." };
  for (const query of ["For how long?", "And how long?", "How many minutes should I give it?"]) {
    assert.equal(focusedCookingFact(withRest, query, history).answer, "Simmer for 8–10 minutes.");
  }
  assert.equal(ask("Simmer the sauce until thick. Rest for 5 minutes.", history).answerStatus, "unsupported");
  for (const text of ["Simmer the soup for 6 minutes.", "Simmer the sauce base for 6 minutes.",
    "If needed, simmer the sauce for 8 minutes.", "Do not simmer the sauce for 8 minutes.",
    "Simmer the sauce for 8 minutes. Stir the sauce for 1 minute.", "Simmer the sauce and rest for 5 minutes."]) {
    assert.equal(ask(text, history), undefined, text);
  }
  assert.equal(ask(current, []), undefined);
  assert.equal(ask(current, [...history, { role: "user", content: "What about the soup?" }, history[1]]), undefined);
});

test("focused facts preserve duration ranges and never promote a second action's time", async () => {
  const { focusedCookingFact } = await loader.import("app/lib/chef-question-plan");
  const ask = (text, query) => focusedCookingFact({ evidenceId: "S4", number: 2, text }, query);
  assert.equal(ask("4. Simmer the rice for about 8–10 minutes.", "How long does step 2 take?").answer, "Simmer for about 8–10 minutes.");
  assert.equal(ask("Bake the rolls for at least 17 minutes until golden.", "How do I know when they are ready?").answer, "Bake the rolls for at least 17 minutes until golden.");
  assert.equal(ask("Cook the beans until just cooked.", "How do I know when the beans are ready?").missingCue, true);
  const bakeGap = ask("Bake until golden, rest for 10 minutes.", "How long do I bake it?");
  assert.equal(bakeGap.answerStatus, "unsupported");
  assert.equal(bakeGap.answer, "No baking time is given in this direction. Bake until golden. Rest for 10 minutes.");
  for (const instruction of [
    "Bake until the sauce bubbles for 5 minutes.",
    "If the crust is pale, bake for 10 minutes.",
    "Do not bake for 10 minutes.",
  ]) assert.equal(ask(instruction, "How long do I bake it?"), undefined, instruction);
  assert.equal(ask("Boil the potatoes for 7 minutes.", "How long do I boil the peas?"), undefined);
  for (const instruction of [
    "Simmer the beans but boil the rice for 5 minutes.",
    "Simmer the beans instead of cooking the rice for 5 minutes.",
    "Simmer the beans to soften them for 8 minutes.",
    "Simmer the beans; they shouldn't cook for 8 minutes.",
  ]) assert.equal(ask(instruction, "How long do I simmer the beans?"), undefined, instruction);
  assert.equal(ask("Cook the beans with the rice until the rice is tender.", "How do I know when the beans are ready?"), undefined);
  assert.equal(ask("Simmer the beans over low heat for 7 minutes.", "How long does it take?").answer, "Simmer the beans over low heat for 7 minutes.");
});
