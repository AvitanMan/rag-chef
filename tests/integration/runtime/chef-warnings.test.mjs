import assert from "node:assert/strict";
import test from "node:test";
import { fixtureRecipes } from "../../../tools/testing/fixtures.mjs";

const kitchenUrl = new URL("/api/kitchen", process.env.RAG_CHEF_TEST_BASE_URL);
const chefUrl = new URL("/api/chef", kitchenUrl);
const modelControl = new URL("/__test/control", process.env.RAG_CHEF_TEST_MODEL_URL);

async function postJson(url, data) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  assert.equal(response.status, 200);
  return response.json();
}

async function readKitchen() {
  const response = await fetch(kitchenUrl);
  assert.equal(response.status, 200);
  return response.json();
}

test("Chef verifies generated warnings against the pinned recipe", async t => {
  const original = fixtureRecipes.find(recipe => recipe.id === "fixture-tomato-rice");
  const before = await readKitchen();
  for (const mode of ["unverified_warning", "unsupported_warning_detail", "supported_warning"]) {
    await t.test(mode, async t => {
      t.after(() => postJson(modelControl, { mode: "valid", resetCalls: true }));
      await postJson(modelControl, { mode, resetCalls: true });
      const answer = await postJson(chefUrl, {
        query: "How much rice is in the original recipe?",
        provider: "ollama",
        model: "test-model",
        profile: { allergies: ["milk"] },
        context: {
          purpose: "planning", recipeId: original.id, kitchenRevision: before.revision,
          today: "2026-10-22", targetDate: "2026-10-22",
        },
      });
      assert.equal(answer.verification.checkedSentenceCount, 2);
      assert.ok(answer.warnings.some(warning => warning.includes("cross-contact")));
      assert.deepEqual(answer.recipes.map(recipe => recipe.id), [original.id]);
      assert.deepEqual(answer.recipes[0].ingredients, original.ingredients);
      assert.deepEqual(answer.recipes[0].instructions, original.instructions);
      assert.ok(answer.citations.some(citation => citation.recipeId === original.id));
      if (mode === "supported_warning") {
        assert.equal(answer.answerStatus, "answered");
        assert.equal(answer.verification.status, "checked");
        assert.ok(answer.warnings.includes("The original recipe uses 200 g rice."));
      } else {
        assert.equal(answer.answerStatus, "unverified");
        assert.equal(answer.verification.status, "rejected");
        assert.doesNotMatch([answer.answer, ...answer.warnings].join("\n"), /chlorophyll|99 g protein/);
        if (mode === "unsupported_warning_detail") assert.equal(answer.answerValidation.reason, "unsupported_detail");
      }
      assert.deepEqual(await readKitchen(), before);
    });
  }
});
