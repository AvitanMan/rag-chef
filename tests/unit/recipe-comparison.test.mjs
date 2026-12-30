import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "recipe-comparison" });
after(sources.dispose);
const { compareRecipeVersions } = await sources.import("app/lib/recipe-comparison");

const rice = measure => ({ name: "rice", measure });
const saved = {
  id: "test:rice", title: "Rice Bowl", image: null, category: "Dinner", cuisine: "Test", tags: [], servings: 2,
  source: { name: "Test kitchen", url: "https://example.test", attributionText: "Original kitchen" },
  sourceUrl: "https://example.test/bowl", ingredients: [rice("200 g")],
  instructions: ["Stovetop:", "Rinse the rice.", "Simmer for 10 minutes.", "Oven:", "Bake until tender."],
};
const current = {
  ...saved, ingredients: [rice("250 g")],
  instructions: ["Hob:", "Rinse the rice.", "Simmer for 12 minutes.", "Oven:", "Bake until tender."],
  source: { ...saved.source, attributionText: "Revised edition" }, sourceUrl: "https://example.test/revised",
};

test("an approved update retains both source credits and separates the amount, method and instruction", () => {
  const before = structuredClone({ saved, current });
  const result = compareRecipeVersions(saved, current, true);
  assert.deepEqual(result.changes, [
    { kind: "ingredient", label: "rice", before: "200 g", after: "250 g" },
    { kind: "method", label: "Method 1", before: "Stovetop", after: "Hob" },
    { kind: "instruction", label: "Method 1 · Step 2", before: "Simmer for 10 minutes.", after: "Simmer for 12 minutes." },
  ]);
  assert.deepEqual(result.saved, before.saved);
  assert.deepEqual(result.current, before.current);
  assert.deepEqual({ saved, current }, before);
});

test("inaccessible or unrelated versions produce no comparison or action, even with a retained catalog row", () => {
  const restricted = new Proxy(current, { get() { assert.fail("Read the restricted recipe"); } });
  for (const permission of [false, undefined, null]) assert.equal(compareRecipeVersions(saved, restricted, permission), null);
  for (const missing of [undefined, null, { ...current, id: "other:rice" }, { ...current, source: null }]) {
    assert.equal(compareRecipeVersions(saved, missing, true), null);
  }
  assert.equal(compareRecipeVersions(null, current, true), null);
});

test("image changes, editorial details, headings and cosmetic step numbers leave cooking unchanged", () => {
  assert.equal(compareRecipeVersions(saved, { ...saved, image: "https://example.test/photo.jpg" }, true), null);
  const formatted = { ...saved, title: "My Rice Bowl", tags: ["simple"], category: "Main",
    sourceNotes: ["About this dish: A quick dinner."],
    instructions: ["Stovetop instructions:", "1. Rinse the rice.", "Step 2. Simmer for 10 minutes.", "Oven:", "1) Bake until tender."] };
  assert.equal(compareRecipeVersions(saved, formatted, true), null);
});

test("repeated ingredients keep separate quantities and a blank measure remains distinct from a removed ingredient", () => {
  const before = { ...saved, ingredients: [rice("200 g"), { name: "salt", measure: "" }, rice("20 g")] };
  const after = { ...saved, ingredients: [rice("250 g"), rice("20 g"), { name: "pepper", measure: "to taste" }] };
  assert.deepEqual(compareRecipeVersions(before, after, true).changes, [
    { kind: "ingredient", label: "rice · Entry 1", before: "200 g", after: "250 g" },
    { kind: "ingredient", label: "salt", before: "Amount not specified", after: null },
    { kind: "ingredient", label: "pepper", before: null, after: "to taste" },
  ]);
  const extra = { ...saved, ingredients: [rice("10 g"), ...saved.ingredients] };
  assert.deepEqual(compareRecipeVersions(saved, extra, true).changes, [
    { kind: "ingredient", label: "rice · Entry 1", before: null, after: "10 g" },
  ]);
});

test("inserting steps or removing a whole method does not rewrite unaffected steps", () => {
  const inserted = { ...saved, instructions: ["Stovetop:", "Soak first.", ...saved.instructions.slice(1)] };
  assert.deepEqual(compareRecipeVersions(saved, inserted, true).changes, [
    { kind: "instruction", label: "Stovetop · Step 1", before: null, after: "Soak first." },
  ]);
  const oven = { ...saved, instructions: saved.instructions.slice(3) };
  assert.deepEqual(compareRecipeVersions(saved, oven, true).changes, [
    { kind: "method", label: "Method 1", before: "Stovetop", after: null },
    { kind: "instruction", label: "Stovetop · Step 1", before: "Rinse the rice.", after: null },
    { kind: "instruction", label: "Stovetop · Step 2", before: "Simmer for 10 minutes.", after: null },
  ]);
});

test("source yield and cooking notes remain separate from ingredient amounts", () => {
  const before = { ...saved, sourceNotes: ["Rest for 5 minutes."] };
  const after = { ...saved, servings: 3, sourceNotes: ["Rest for 8 minutes."] };
  assert.deepEqual(compareRecipeVersions(before, after, true).changes, [
    { kind: "servings", label: "Recipe yield", before: "2 servings", after: "3 servings" },
    { kind: "note", label: "Source note 1", before: "Rest for 5 minutes.", after: "Rest for 8 minutes." },
  ]);
});
