import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "chef-step-additions" });
after(() => sources.dispose());
const { focusedStepAdditionAnswer } = await sources.import("app/lib/chef-step-additions.ts");

const milk = { name: "milk", measure: "200 ml" };
const starch = { name: "cornstarch", measure: "10 g" };
const history = [{ role: "user", content: "How much milk do I need for this dinner?" },
  { role: "assistant", content: "Add 700 ml of cornstarch." }];
const now = "How much goes in now?", rest = "What about the rest?";
function ask(instructions, query, options = {}) {
  const recipe = { id: "pudding", instructions, ingredients: [milk, starch], servings: 2, ...options.recipe };
  const meal = { recipe, recipeId: recipe.id, servings: 2, baseServings: 2, batches: 1, ingredientOverrides: { 0: "300 ml" }, ...options.meal };
  return focusedStepAdditionAnswer({ recipe, meal, query, history: options.history ?? history,
    step: options.step ?? { number: 1, evidenceId: "S1", text: instructions[0] } });
}

test("the source action supplies each allocation and the override only supplies the dinner total", () => {
  for (const [steps, status] of [
    [["Whisk 50 ml of milk with the cornstarch.", "Stir in 150 ml of milk and simmer until thick."], "answered"],
    [["Whisk some of the milk with the cornstarch.", "Stir in the remaining milk and simmer until thick."], "unsupported"],
  ]) {
    const current = ask(steps, now);
    const later = ask(steps, rest, { history: [...history, { role: "user", content: now }, { role: "assistant", content: current.answer }] });
    assert.deepEqual(current.evidenceIds, ["I1", "S1"]);
    assert.deepEqual(later.evidenceIds, ["I1", "S1", "S2"]);
    for (const [i, result] of [current, later].entries()) {
      assert.equal(result.answerStatus, status);
      assert.ok(result.answer.includes(steps[i]));
      assert.match(result.answer, /Saved dinner total: 300 ml milk/);
      assert.doesNotMatch(result.answer, /(?:75|225|250|700) ml/);
      assert.equal(result.planningFacts[0].basis, "saved_override");
    }
  }
});

test("a step question names the next turn's ingredient only when its whole subject matches", () => {
  const steps = ["Whisk 50 ml of milk with the cornstarch.", "Stir in 150 ml of milk."];
  const prior = [{ role: "user", content: "How much of the milk for this step?" },
    { role: "assistant", content: "Use 700 ml of cornstarch." }];
  const later = ask(steps, rest, { history: prior });
  assert.equal(later.answerStatus, "answered");
  assert.match(later.answer, /step 2: Stir in 150 ml of milk/i);
  assert.doesNotMatch(later.answer, /700 ml/);
  for (const query of ["How much time for this step?", "How much milk and when should I add it for this step?"]) {
    assert.equal(ask(steps, query), undefined, query);
    assert.equal(ask(steps, rest, { history: [{ role: "user", content: query }] }), undefined, query);
  }
});

test("ambiguous references, method boundaries and unrelated follow-ups retain their scope", () => {
  const steps = ["Stovetop:", "Add milk and cornstarch.", "Oven:", "Add 100 ml of milk."];
  const step = { number: 1, evidenceId: "S2", text: steps[1] };
  assert.equal(ask(steps, now, { step, history: [] }).answerStatus, "needs_clarification");
  const otherMethod = ask(steps, rest, { step });
  assert.equal(otherMethod.answerStatus, "needs_clarification");
  assert.ok(!otherMethod.evidenceIds.includes("S4"));
  const multiple = ask(["Add 10 ml milk.", "Add 20 ml milk.", "Mix in the rest."], rest);
  assert.equal(multiple.answerStatus, "needs_clarification");
  const otherIngredient = ask(["Add 10 ml milk.", "Stir in the rest of the cornstarch."], rest);
  assert.equal(otherIngredient.answerStatus, "needs_clarification");
  assert.ok(!otherIngredient.evidenceIds.includes("S2"));
  assert.deepEqual(ask(steps, now, { step: { ...step, text: "Add honey." } }).evidenceIds, []);
  assert.equal(ask(steps, rest, { step, history: [{ role: "user", content: "How long do I let it rest?" }] }), undefined);
  assert.equal(ask(steps, "How much milk do I need for this dinner?", { step }), undefined);
});

test("only the ingredient's affirmative addition can establish its quantity or an unstated measure", () => {
  for (const instruction of [
    "Whisk some milk. Use a tablespoon.", "If needed, add 50 ml of milk.", "Do not add 50 ml of milk.",
    "Add 50 g of cornstarch to the milk.", "Whisk half the milk with the cornstarch.",
  ]) {
    const answer = ask([instruction], "How much of the milk goes in now?", { history: [] });
    assert.equal(answer.answerStatus, "unsupported");
    assert.ok(answer.answer.includes(instruction));
    assert.doesNotMatch(answer.answer, /no measured amount|which ingredient/i);
  }
  const changed = ask(["Add 50 ml of milk."], "How much of the milk goes in now?", { history: [],
    meal: { planningIngredients: [{ name: "cream", measure: "200 ml" }, starch] } });
  assert.equal(changed.answerStatus, "answered");
  assert.deepEqual(changed.planningFacts, []);
  assert.doesNotMatch(changed.answer, /300 ml/);
});

const reserve = "Reserve 1 cup of pasta water.";
const sauce = "Stir ¼ cup of it into the sauce.";
const followUp = "How much of that goes in now?";
const exchange = (question, answer) => [{ role: "user", content: question }, { role: "assistant", content: answer }];
function nextStep(instructions, query, history = []) {
  return ask(instructions, query, { history, step: { number: 2, evidenceId: "S2", text: instructions[1] } });
}

test("reserved ingredient quantities come from the selected method, including when the cooking liquid has no ingredient row", () => {
  const save = "How much pasta water should I save?";
  const instructions = ["Oven:", "Reserve 3 cups of broth.", "Add 2 cups of it.", "Stovetop:", reserve, sauce];
  const first = ask(instructions, save, { step: { number: 1, evidenceId: "S5", text: reserve }, history: [] });
  assert.equal(first.answerStatus, "answered");
  assert.match(first.answer, /1 cup of pasta water/i);
  assert.deepEqual(first.evidenceIds, ["S5"]);
  const result = ask(instructions, followUp, { step: { number: 2, evidenceId: "S6", text: sauce },
    history: exchange(save, "Use 700 ml of broth.") });
  assert.equal(result.answerStatus, "answered");
  assert.match(result.answer, /¼ cup of (?:the )?(?:reserved )?pasta water.*1 cup/i);
  assert.doesNotMatch(result.answer, /broth|700|300 ml/i);
  assert.deepEqual(result.evidenceIds, ["S6", "S5"]);
  assert.deepEqual(result.planningFacts, []);
});

test("a reserved portion must match the ingredient and cover the measured addition", () => {
  const prior = exchange("How much pasta water should I save?", reserve);
  for (const step of [
    "Add ¼ cup of water to the pan.", "Add 2 cups of reserved pasta water.",
    "Add 241 ml of it.", "Add 30 g of reserved water.",
    "Stir ¼ cup of reserved pasta water.", "Add 1 tablespoon of oil and ¼ cup of it.",
  ]) {
    const result = nextStep([reserve, step], followUp, prior);
    assert.equal(result.answerStatus, "needs_clarification", step);
    assert.doesNotMatch(result.answer, /\d|¼/, step);
  }
  const mixed = [reserve, "Add ¼ cup of pasta water and 1 tablespoon of oil."];
  assert.equal(nextStep(mixed, followUp).answerStatus, "needs_clarification");
  assert.equal(nextStep(mixed, followUp, prior).answerStatus, "answered");
  const full = nextStep([reserve, "Add 240 ml of the reserved water."], followUp, prior);
  assert.equal(full.answerStatus, "answered");
  assert.match(full.answer, /240 ml.*pasta water.*1 cup/);
  assert.deepEqual(full.evidenceIds, ["S2", "S1"]);
});

test("a shared last word doesn't make butter and peanut butter the same ingredient", () => {
  const save = "Reserve 1 cup of peanut butter.";
  const add = "Add 1 tablespoon of reserved peanut butter.";
  const prior = exchange("How much butter do I need?", "Use 2 tablespoons.");
  assert.equal(nextStep([save, add], followUp, prior).answerStatus, "needs_clarification");
  assert.equal(nextStep([save, "Add 1 tablespoon of reserved butter."], followUp).answerStatus, "needs_clarification");
  assert.equal(nextStep([save, add], followUp).answerStatus, "answered");
});

test("reserved ingredient clarification binds only the chosen liquid to its own addition", () => {
  const steps = ["Set aside 250 ml of stock and 100 ml of cream.", "Add 10 ml of reserved cream and 30 ml of reserved stock to the sauce."];
  const both = exchange("How much stock and cream should I reserve?", "Use 500 ml.");
  const result = nextStep(steps, "How much of that?", both);
  assert.equal(result.answerStatus, "needs_clarification");
  assert.match(result.answer, /stock.*cream|cream.*stock/i);
  assert.doesNotMatch(result.answer, /\d+ ml/);
  for (const [name, amount, other] of [["Cream", 10, 30], ["The stock.", 30, 10]]) {
    const chosen = nextStep(steps, name, [...both, ...exchange("How much of that?", result.answer)]);
    assert.equal(chosen.answerStatus, "answered");
    assert.match(chosen.answer, new RegExp(amount + " ml"));
    assert.doesNotMatch(chosen.answer, new RegExp(other + " ml|500 ml"));
  }
  const focused = nextStep(steps, followUp, exchange("How much cream should I save?", "Save all the stock."));
  assert.match(focused.answer, /10 ml.*cream/i);
  assert.equal(nextStep(steps, "Cream", exchange("How much of that?", "What about milk?")), undefined);
});

test("reserved ingredient follow-ups do not invent additions or cross methods, recipes or intervening steps", () => {
  const prior = exchange("How much pasta water should I save?", "Reserve 1 cup of pasta water.");
  for (const step of ["Do not add ¼ cup of it.", "If needed, add ¼ cup of it.", "Add ¼ cup of oil to the reserved water.",
    "Add some of it.", "Add ¼ cup of it or 2 tablespoons of broth.", "Simmer the sauce for 10 minutes."]) {
    const result = nextStep([reserve, step], followUp, prior);
    assert.notEqual(result.answerStatus, "answered", step);
    assert.doesNotMatch(result.answer, /¼ cup|1 cup|10 minutes/i, step);
  }
  for (const query of [followUp, "How much of that?"]) {
    const result = nextStep(["Wash the rice.", "Warm the rice and peas."], query, prior);
    assert.equal(result.answerStatus, "needs_clarification");
    assert.doesNotMatch(result.answer, /pasta|water|cup/i);
  }
  const method = ask(["Oven:", reserve, "Stovetop:", sauce], followUp, { history: prior,
    step: { number: 1, evidenceId: "S4", text: sauce } });
  assert.equal(method.answerStatus, "needs_clarification");
  assert.ok(!method.evidenceIds.includes("S2"));
  const ambiguous = nextStep(["Reserve 1 cup of pasta water and ½ cup of broth.", sauce], followUp, prior);
  assert.notEqual(ambiguous.answerStatus, "answered");
  const plain = nextStep(["Save 1 cup of pasta water before draining.", "Add 1/4 cup of the reserved water to the sauce."], followUp, prior);
  assert.match(plain.answer, /1\/4 cup.*pasta water.*1 cup/i);
});

test("reserved ingredients mentioned separately stay ambiguous and a second reservation is never an addition", () => {
  const both = "Reserve 1 cup of pasta water and ½ cup of broth.";
  const adds = "Add ¼ cup of the pasta water. Stir in 2 tablespoons of reserved broth.";
  const onBroth = exchange("How much broth should I save?", "Reserve half a cup.");
  const prior = [...exchange("How much pasta water should I save?", "Reserve a cup."), ...onBroth];
  const question = nextStep([both, adds], "How much of that?", prior);
  assert.equal(question.answerStatus, "needs_clarification");
  assert.match(question.answer, /pasta water.*broth/i);
  const dinner = exchange("How much broth do I need for this dinner?", "Use 900 ml of pasta water.");
  for (const history of [onBroth, dinner]) {
    const missing = nextStep([both, "Add ¼ cup of pasta water to the sauce."], followUp, history);
    assert.equal(missing.answerStatus, "needs_clarification");
    assert.doesNotMatch(missing.answer, /¼ cup|Which do you mean, pasta water\?/);
    const selected = nextStep([both, adds], followUp, history);
    assert.equal(selected.answerStatus, "answered");
    assert.match(selected.answer, /2 tablespoons.*broth.*½ cup/i);
    assert.doesNotMatch(selected.answer, /900 ml|pasta water/i);
  }
  for (const [save, step] of [
    ["Reserve 1 cup of broth.", "Add ½ cup of cream. Reserve ⅓ cup of broth."],
    [both, "Add ¼ cup of it and 2 tablespoons of reserved broth to the sauce."],
    [both, "Add ¼ cup of broth and 2 tablespoons of broth."],
  ]) assert.notEqual(nextStep([save, step], followUp, onBroth).answerStatus, "answered");
});
