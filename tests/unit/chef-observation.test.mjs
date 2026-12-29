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
