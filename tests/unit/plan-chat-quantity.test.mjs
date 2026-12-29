import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "plan-chat-quantity", externals: { "cloudflare:workers": "export const env = {};" } });
after(loader.dispose);
const { purchaseQuantityTurn } = await loader.import("app/lib/plan-chat-quantity");
const { parseChefPlanIntent, interpretChefPlanIntent } = await loader.import("app/lib/chef-plan-intent");
const purchase = Object.freeze({ kind: "purchase", name: "rice", itemKey: "private-row-key", measure: "200 g" });
const noModel = () => assert.fail("Expected local arithmetic without a model");
const turn = (query, overrides = {}, chef = noModel) =>
  purchaseQuantityTurn({ query, pendingActions: [purchase], ...overrides }, {}, undefined, chef);

test("a quarter and a quarter less use the existing purchase and distinguish questions from edits", async () => {
  for (const [message, measure] of [["Make it a quarter of that", "50 g"], ["Reduce it by a quarter", "150 g"]]) {
    assert.deepEqual((await turn(message)).actions, [{ ...purchase, measure }]);
  }
  for (const [message, expected] of [
    ["How much would a quarter be?", "50 g"],
    ["What does a quarter of the proposed purchase come to in grams?", "50 g"],
    ["Just doing the arithmetic here: how much would 25 percent of that purchase weigh?", "50 g"],
    ["How many grams would a quarter be?", "50 g"],
    ["What would a quarter weigh?", "50 g"],
    ["I'm checking the maths. What would one fourth of that rice weigh?", "50 g"],
    ["Tell me the weight of one part out of four equal parts of that rice purchase.", "50 g"],
    ["Just tell me what one fourth of the proposed quantity weighs.", "50 g"],
    ["If I took only 25 percent of that amount, how many grams would that be?", "50 g"],
    ["How much would be left after taking a quarter?", "150 g"],
  ]) {
    const reply = await turn(message);
    assert.equal(reply.kind, "answer");
    assert.ok(reply.message.endsWith(` ${expected}.`), reply.message);
    assert.equal(reply.actions, undefined);
    assert.equal(reply.clearProposal, false);
    assert.equal(reply.awaitingCorrection, undefined);
  }
  assert.equal((await turn("Make it a quarter of that", { pendingActions: [{ ...purchase, measure: "1 kg" }] })).actions[0].measure, "250 g");
});

test("unfamiliar quantity requests use a local classification, with no model-supplied amount or action", async () => {
  for (const [query, intent] of [
    ["Could you scale the proposed quantity down to a quarter, please?", "revise"],
    ["I'm checking the maths. How many grams is one fourth of that rice purchase?", "explain"],
    ["I reckon a quarter would do", "clarify"],
  ]) {
    let generationCalls = 0;
    const reply = await turn(query, { provider: "openai", model: "cloud-model" }, async (operation, { input }) => {
      assert.equal(operation, "plan-intent");
      assert.deepEqual(input, { task: "purchase_quantity", query, name: "rice", model: undefined });
      const result = await interpretChefPlanIntent(parseChefPlanIntent(input), { async generate(request) {
        generationCalls++;
        assert.equal(request.provider, "ollama");
        assert.notEqual(request.model, "cloud-model");
        assert.deepEqual(request.schema.properties.intent.enum, ["revise", "explain", "clarify"]);
        assert.deepEqual(JSON.parse(request.userPrompt), { pending: "one rice purchase waiting for review", message: query });
        return { intent };
      } });
      return Response.json(result);
    });
    assert.equal(generationCalls, 1, query);
    if (intent === "revise") assert.deepEqual(reply.actions, [{ ...purchase, measure: "50 g" }]);
    else {
      assert.equal(reply.kind, intent === "explain" ? "answer" : "clarification");
      if (intent === "explain") assert.ok(reply.message.endsWith(" 50 g."), reply.message);
      assert.equal(reply.actions, undefined);
      assert.equal(reply.clearProposal, false);
      assert.equal(reply.awaitingCorrection, undefined);
    }
  }
  const malformed = await turn("I reckon a quarter would do", {}, async () => Response.json({ intent: "revise", measure: "2 kg" }));
  assert.equal(malformed.kind, "clarification");
  assert.equal(malformed.actions, undefined);
  const removed = await turn("Take a quarter out of the rice purchase", {}, async () => Response.json({ intent: "revise" }));
  assert.deepEqual(removed.actions, [{ ...purchase, measure: "150 g" }]);
  const remaining = await turn("How much would the rice purchase weigh if I took a quarter out?", {}, async () => Response.json({ intent: "explain" }));
  assert.ok(remaining.message.endsWith(" 150 g."), remaining.message);
});

test("invalid targets, directions and unrepresentable amounts keep the review", async () => {
  for (const [query, actions] of [
    ["Make it a quarter of that", [purchase, { ...purchase, name: "flour" }]],
    ["Scale the flour down to a quarter of that amount", [purchase]],
    ["Please make the flour purchase a quarter", [purchase]],
    ["Make it a quarter of the flour", [purchase]],
    ["Increase it by a quarter", [purchase]],
    ["Keep a quarter more in the rice purchase", [purchase]],
    ["Reduce it by a quarter or half", [purchase]],
    ["Make it a quarter of that", [{ ...purchase, measure: "a bag" }]],
    ["Make it a quarter of that", [{ ...purchase, measure: "0.000001 g" }]],
    ["How many grams would a quarter of the purchase be?", [{ ...purchase, measure: "2 jars" }]],
  ]) {
    const reply = await turn(query, { pendingActions: actions });
    assert.equal(reply.kind, "clarification", query);
    assert.equal(reply.clearProposal, false);
    assert.equal(reply.actions, undefined);
  }
  for (const message of ["Why do I quarter the tomatoes?", "Cook the rice for a quarter of an hour?", "Make it 1/4 cup"]) {
    assert.equal(await turn(message), undefined, message);
  }
});
