import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "recipe-instructions" });
after(sources.dispose);
const { instructionSections, methodDirections } = await sources.import("app/lib/recipe-instructions");

test("numbered methods restart visible steps while keeping the original source text and positions", () => {
  const instructions = [
    "1. Stovetop instructions:", "Step #1:", "  1) Simmer.  ", "2. Stir.",
    "2. Oven directions:", "Directions:", "Step 1. Bake.",
  ];
  assert.deepEqual(instructionSections({ title: "Rice", instructions }), [
    { title: "Stovetop", steps: ["Simmer.", "Stir."] },
    { title: "Oven", steps: ["Bake."] },
  ]);
  const stir = { evidenceId: "S4", number: 2, text: "2. Stir." };
  const bake = { evidenceId: "S7", number: 1, text: "Step 1. Bake." };
  assert.deepEqual(methodDirections({ instructions }), []);
  assert.deepEqual(methodDirections({ instructions }, stir), [
    { evidenceId: "S3", number: 1, text: "  1) Simmer.  " }, stir,
  ]);
  assert.deepEqual(methodDirections({ instructions }, bake), [bake]);
  assert.deepEqual(methodDirections({ instructions }, { ...bake, text: "Bake." }), []);
});

test("a single method uses the recipe title for display and retains its numbered evidence", () => {
  const instructions = ["Instructions:", "1. Follow the package instructions."];
  for (const [title, expected] of [
    ["Pressure cooker rice", "Instant Pot"], ["Crockpot beans", "Slow cooker"],
    ["Air fryer potatoes", "Air fryer"], ["Pasta", "Main method"],
  ]) {
    assert.deepEqual(instructionSections({ title, instructions }), [
      { title: expected, steps: ["Follow the package instructions."] },
    ]);
  }
  assert.deepEqual(methodDirections({ instructions }), [{ evidenceId: "S2", number: 1, text: instructions[1] }]);
});

test("empty methods and placeholder lines produce no visible steps or evidence", () => {
  const instructions = [" ", "Directions", "1. Main method:", "Step #2", "Alternative method:", "Instructions:"];
  assert.deepEqual(instructionSections({ title: "Soup", instructions }), []);
  assert.deepEqual(methodDirections({ instructions }), []);
});
