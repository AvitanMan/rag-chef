import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "kitchen-navigation" });
after(() => sources.dispose());
const { restoreNavigationEntry } = await sources.import("app/lib/kitchen-navigation.ts");

const today = "2026-10-22";
const kitchen = { pantry: [], meals: {} };
const chef = {
  view: "chef", flow: { kind: "discovery", date: today, origin: "plan" },
  useSoonId: null, pantryFilter: "all", pantryFocusId: null,
};
const recipe = { id: "rice", title: "Tomato Rice" };

test("a dinner preview keeps its portions and refinements, and only skips resets on its own section", () => {
  const instant = { date: today, portions: 4, refinements: ["without dairy"], failedPrompt: "rice for dinner" };
  const saved = { ...chef, recipeDetail: { recipeId: recipe.id, instant } };
  const same = restoreNavigationEntry(saved, chef, kitchen, [recipe], today);
  assert.equal(same.drawerOnly, true);
  assert.deepEqual(same.detail, { recipe, reference: saved.recipeDetail });
  const other = restoreNavigationEntry(saved, { ...chef, view: "recipes" }, kitchen, [recipe], today);
  assert.equal(other.drawerOnly, false);
  assert.deepEqual(other.entry, saved);
});

test("unreadable or malformed Pantry history can only return an open drawer to its own section", () => {
  const drawer = { ...chef, recipeDetail: { recipeId: recipe.id } };
  for (const saved of [
    undefined,
    { ...chef, view: "pantry", pantryIngredients: ["rice", 42] },
    { ...chef, flow: { ...chef.flow, kind: "pantry", ingredients: Array(501).fill("rice") } },
  ]) {
    assert.equal(restoreNavigationEntry(saved, chef, kitchen, [recipe], today), null);
    assert.deepEqual(restoreNavigationEntry(saved, drawer, kitchen, [recipe], today),
      { entry: chef, detail: null, drawerOnly: true });
  }
});

test("an expired Pantry batch loses its Use soon selection but remains available for review", () => {
  const pantry = [{ id: "milk", name: "milk", measure: "250 ml", useBy: "2026-10-21" }];
  const saved = { ...chef, view: "pantry", useSoonId: "milk", pantryFocusId: "milk", pantryFilter: "past" };
  const { entry } = restoreNavigationEntry(saved, chef, { ...kitchen, pantry }, [], today);
  assert.equal(entry.useSoonId, null);
  assert.equal(entry.pantryFocusId, "milk");
  assert.equal(entry.pantryFilter, "past");
  assert.equal(entry.pantryLocation, "all");
});
