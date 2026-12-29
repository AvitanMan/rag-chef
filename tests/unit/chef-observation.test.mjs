import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "chef-observation" });
const { cookingObservation, resolveObservation } = await sources.import("app/lib/chef-observation.ts");
after(() => sources.dispose());

const history = [
  { role: "user", content: "Is the pie done?" },
  { role: "assistant", content: "What is the filling doing?" },
];
const step = "If the filling bubbles, remove the pie. If the filling is still, bake for 5 minutes. Stop after 20 minutes.";
const report = "It's motionless.";
const observation = cookingObservation(step, report, history);

test("a timed direction retains its total limit even without the word 'again'", async () => {
  const prompts = [];
  const models = { async generate({ userPrompt }) {
    prompts.push(JSON.parse(userPrompt));
    return { choice: prompts.length === 1 ? "B" : "A" };
  } };
  const result = await resolveObservation(observation, models, "test", new AbortController().signal);
  assert.equal(result.answer, "If the filling is still, bake for 5 minutes. Stop after 20 minutes.");
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0].A, prompts[1].B);
  assert.equal(prompts[0].B, prompts[1].A);
  assert.doesNotMatch(JSON.stringify(prompts), /remove the pie|bake for|20 minutes|choice/);
});

test("asking about the limit does not mean the cook reached it", async () => {
  const turns = [{ role: "user", content: "How many minutes should it bake?" }, history[1]];
  const choices = ["B", "A"];
  const result = await resolveObservation(cookingObservation(step, report, turns),
    { async generate() { return { choice: choices.shift() }; } }, "test", new AbortController().signal);
  assert.equal(result.answer, "If the filling is still, bake for 5 minutes. Stop after 20 minutes.");
});

test("a reported duration before a question counts toward a total, a proposed duration does not", async () => {
  const bounded = step.replace("20 minutes.", "20 minutes total.");
  const more = "If the filling is still, bake for 5 minutes. Stop after 20 minutes total.";
  for (const [prior, expected] of [
    ["I baked it for 15 minutes total, should I stop?", more],
    ["I baked it for 16 minutes total, should I stop?", "Stop after 20 minutes total."],
    ["Should I bake it for 20 minutes total?", more],
    ["Should I wait for 20 minutes total, or is 15 minutes long enough?", more],
    ["It’s been 20 minutes so can I take it out now?", "Stop after 20 minutes total."],
    ["It’s been 10 minutes. I waited another 10 minutes. Ready?", "Stop after 20 minutes total. How long has it cooked in total?"],
    ["Have I reached the time limit?", more],
    ["It has been 20 minutes. Ready?", "Stop after 20 minutes total."],
    ["The first 15 minutes are up. Ready?", more],
    ["The initial 16 minutes have elapsed. Ready?", "Stop after 20 minutes total."],
    ["The first 12 minutes are up and another 5 minutes have passed. Ready?", "Stop after 20 minutes total. How long has it cooked in total?"],
    ["It’s been 10 minutes. Ready?", more],
  ]) {
    const choices = ["B", "A"];
    const current = cookingObservation(bounded, report, [{ role: "user", content: prior }, history[1]]);
    const result = await resolveObservation(current,
      { async generate() { return { choice: choices.shift() }; } }, "test", new AbortController().signal);
    assert.equal(result.answer, expected, prior);
  }
});

test("the initial bake and extra baking time are separate periods", async () => {
  const turns = [{ role: "user", content: "It baked for 25 minutes. Ready?" }, history[1]];
  const bounded = step.replace("20 minutes.", "10 extra minutes.");
  for (const [query, expected] of [
    [report, "If the filling is still, bake for 5 minutes. Stop after 10 extra minutes."],
    ["Still not bubbling after another 5 minutes.", "Stop after 10 extra minutes. How much extra time has passed?"],
  ]) {
    const choices = ["B", "A"];
    const result = await resolveObservation(cookingObservation(bounded, query, turns),
      { async generate() { return { choice: choices.shift() }; } }, "test", new AbortController().signal);
    assert.equal(result.answer, expected);
  }
});

test("reported rounds and extensions count toward the extra allowance", async () => {
  for (const [cap, prior, question] of [
    ["two extra rounds", "I did two rounds. Should I keep going?", "How many rounds have you done?"],
    ["2 extra minutes", "I baked it two minutes longer. Is it done?", "How much extra time has passed?"],
  ]) {
    const choices = ["B", "A"];
    const turns = [{ role: "user", content: prior }, history[1]];
    const current = cookingObservation(step.replace("20 minutes", cap), report, turns);
    const result = await resolveObservation(current,
      { async generate() { return { choice: choices.shift() }; } }, "test", new AbortController().signal);
    assert.equal(result.answer, "Stop after " + cap + ". " + question);
    assert.equal(result.answerStatus, "needs_clarification");
  }
});

test("removing a lid to keep cooking preserves the total limit, removing the pot ends the step", async () => {
  const wet = "If the surface is wet, remove the lid and cook 2 minutes more.";
  const dry = "If the surface is dry, remove the pot from the heat.";
  const limit = "Stop after 12 minutes total.";
  const turns = [
    { role: "user", content: "Is the rice done?" },
    { role: "assistant", content: "How does the rice surface look?" },
  ];
  for (const [query, choices, expected] of [
    ["It is wet.", ["A", "B"], wet + " " + limit],
    ["It is dry.", ["B", "A"], dry],
  ]) {
    const observation = cookingObservation(`Check the rice surface. ${wet} ${dry} ${limit}`, query, turns);
    const models = { async generate() { return { choice: choices.shift() }; } };
    const result = await resolveObservation(observation, models, "test", new AbortController().signal);
    assert.equal(result.answer, expected);
    assert.equal(result.answerStatus, "answered");
    assert.equal(choices.length, 0);
  }
});

test("a total limit follows continued cooking but not cooling or serving", () => {
  const limit = "Remove the pie after 20 minutes total.";
  for (const [action, continues] of [
    ["remove the foil and bake until golden", true],
    ["remove the foil and return to the oven for 2 minutes", true],
    ["remove the lid and gently simmer for 3 minutes", true],
    ["remove the lid and give it 2 more minutes", true],
    ["stop stirring and let it bubble for a minute", true],
    ["remove the cover", true],
    ["drain the beans and gently simmer in stock", true],
    ["remove the pan from the heat and toss with herbs and lemon", false],
    ["remove the tart and let it cool for 10 minutes", false],
    ["turn off the heat, then serve", false],
    ["stop stirring, then simmer for 1 minute", true],
    ["remove the parchment to continue baking", true],
    ["remove the pie from the oven and let it cool", false],
    ["take the roast off the grill and set it aside", false],
    ["remove the lid and serve immediately", false],
    ["turn off the heat to let it cool", false],
    ["turn off the heat and cover the pan", false],
    ["drain and serve", false],
  ]) {
    const branch = `If the filling bubbles, ${action}.`;
    const result = cookingObservation(`${branch} If the filling is still, bake for 5 minutes. ${limit}`, report, history);
    assert.equal(result.branches[0].instruction, continues ? branch + " " + limit : branch);
  }
});

test("only a report following a related question and a simple two-way test qualifies", () => {
  for (const [direction, query, turns] of [
    [step, report, []],
    [step, report, [history[0], { role: "assistant", content: "What color is the crust?" }]],
    [step, "What should I substitute?", history],
    ["Press the dough and divide it in half. " + step, report, history],
    ["Lift the lid, stir well. " + step, report, history],
    [step + " Let cool before cutting.", report, history],
    [step.replace("remove the pie", "remove the pie unless the center is raw"), report, history],
    [step.replace("is still", "bubbles"), report, history],
  ]) assert.equal(cookingObservation(direction, query, turns), undefined);
});

test("an unclear or malformed choice and an unavailable reviewer cannot introduce an action or retry", async () => {
  for (const replies of [[{ choice: "unclear" }], [{ choice: "A", action: "bake" }], [{ choice: "A" }, new Error("offline")]]) {
    let calls = 0;
    const models = { async generate() {
      const reply = replies[calls++];
      if (reply instanceof Error) throw reply;
      return reply;
    } };
    const result = await resolveObservation(observation, models, "test", new AbortController().signal);
    assert.equal(calls, replies.length);
    assert.equal(result.answerStatus, "needs_clarification");
    assert.match(result.answer, /filling bubbles.*filling is still.*\?$/);
    assert.doesNotMatch(result.answer, /bake|remove|minutes/);
  }
});

test("cancellation between readings aborts instead of asking for more detail", async () => {
  const controller = new AbortController();
  let calls = 0;
  const models = { async generate() {
    calls++;
    controller.abort();
    return { choice: "B" };
  } };
  await assert.rejects(resolveObservation(observation, models, "test", controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("only suggest another interval when it fits before the stated total limit", async () => {
  const bounded = step.replace("20 minutes.", "20 minutes total.");
  for (const [time, fits] of [
    ["12 minutes", true], ["900 seconds", true], ["16 minutes", false], ["21 minutes", false],
  ]) {
    const choices = ["B", "A"];
    const current = cookingObservation(bounded, "It's motionless after " + time + " total.", history);
    const result = await resolveObservation(current,
      { async generate() { return { choice: choices.shift() }; } }, "test", new AbortController().signal);
    assert.equal(result.answerStatus, "answered");
    assert.equal(result.answer, fits ? "If the filling is still, bake for 5 minutes. Stop after 20 minutes total." : "Stop after 20 minutes total.");
  }
});
