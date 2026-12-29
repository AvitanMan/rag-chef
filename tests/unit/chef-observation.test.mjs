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
