import { attachKitchenBinding } from "../../support/kitchen-binding.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../../tools/testing/load-source.mjs";
import { attachCatalogReadBinding } from "../../support/catalog-binding.mjs";
import { attachChefBinding } from "../../support/chef-binding.mjs";
import { createSqliteD1 } from "../../support/sqlite-d1.mjs";
// Execute the real transitive graph and replace only storage boundaries.
const sources = await createSourceLoader({ name: "chef-context", externals: { "cloudflare:workers": "export const env = {};" }, overrides: {
  "app/lib/kitchen-store.ts": `
    export const fixture = { document: null, reads: 0 };
    export async function getKitchenDocument() { fixture.reads++; return fixture.document; }
    export async function saveKitchenDocument() { throw new Error("Chef cannot write kitchen state"); }
    export class KitchenConflictError extends Error {}
  `,
  "app/lib/recipe-store.ts": `
    export const fixture = { records: [] };
    export async function listCatalogRecipes() { return fixture.records; }
    export async function listStoredRecipeEmbeddings() { return []; }
    export async function getRecipeSourcePolicy() { return null; }
    export async function isRecipeCatalogConfigured() { return true; }
    export function catalogRecipeId() { throw new Error("Chef cannot create catalog identities"); }
  `,
} });
const operationalSql = await createSqliteD1();
const load = name => sources.import(name === "chef-route" ? "app/api/chef/route.ts" : `app/lib/${name}.ts`);
const { chefMealPreview, chefMealHash, chefMealReadiness, chefPantryProjection, chefRecipeHash, recipeEvidence, selectQuestionEvidence, cookingSourceStep, cookingMethodStep, focusedCookingStep, cookingTechniqueGuides, isCookingMeaningQuestion, focusedCookingMeaningAnswer } = await load("chef-context");
const { parseChefRequest, CHEF_RESPONSE_JSON_SCHEMA } = await load("chef-schema");
const { mealReadiness } = await load("quantities");
const { parseKitchenBackup } = await load("kitchen-backup");
const { createPlannedMeal, localDate, addDateDays } = await load("kitchen-state");
const { plannedDinnerFingerprint } = await load("cooking-session");
const { fixture: kitchenFixture } = await load("kitchen-store");
const { fixture: catalogFixture } = await load("recipe-store");
const { EVERYDAY_RECIPES } = await load("everyday-collection");
const { LEGACY_EVERYDAY_DIRECTIONS } = await load("everyday-legacy-directions");
const { recipeEvidenceExcerpt } = await sources.import("app/components/ChefGrounding.tsx");
const { env } = await sources.import("cloudflare:workers");
env.DB = operationalSql.binding;
await attachCatalogReadBinding(sources, env);
await attachKitchenBinding(sources, env, { readOnly: true });
await attachChefBinding(sources, env);
const { POST } = await load("chef-route");
const { isPlanningQuantityQuestion, planningQuantityAnswer } = await load("chef-planning-answer");
after(async () => { operationalSql.close(); await sources.dispose(); });
const recipe = { id: "rice", title: "Rice", ingredients: [{ name: "rice, cooked", measure: "400 g" }, { name: "tomato", measure: "2" }], instructions: Array.from({ length: 30 }, (_, i) => `Source direction ${i + 1}.`), servings: 2, sourceUrl: "https://example.invalid/rice" };
test("recipe version includes source quantities, directions and yield while ignoring display-only images", async () => {
  assert.equal(await chefRecipeHash(recipe), await chefRecipeHash({ ...recipe, image: "new" }));
  assert.notEqual(await chefRecipeHash(recipe), await chefRecipeHash({ ...recipe, servings: 4 }));
  assert.notEqual(await chefRecipeHash(recipe), await chefRecipeHash({ ...recipe, instructions: ["Changed"] }));
  assert.notEqual(await chefRecipeHash(recipe), await chefRecipeHash({ ...recipe, sourceNotes: ["Total time: 30 minutes."] }));
});
test("source notes have canonical IDs without renumbering ingredients or steps", () => {
  const source = { ...recipe, sourceNotes: ["Total time: 45 minutes.", "Protein: 12 g per serving."] };
  assert.deepEqual(recipeEvidence(source).slice(-2), source.sourceNotes.map((text, index) => ({ evidenceId: `N${index + 1}`, text })));
  assert.deepEqual(recipeEvidence(source).slice(0, 32), recipeEvidence(recipe));
  assert.deepEqual(selectQuestionEvidence(source, "Explain this step", "S20").slice(-2), recipeEvidence(source).slice(-2));
  const validId = new RegExp(CHEF_RESPONSE_JSON_SCHEMA.properties.sourceFacts.items.properties.evidenceId.pattern);
  for (const id of ["I1", "S20", "N1", "N20"]) assert.ok(validId.test(id), id);
  for (const id of ["N0", "N01", "N-1", "Q1"]) assert.ok(!validId.test(id), id);
});
test("step evidence keeps original IDs and adjacent directions without sending an entire long method", () => {
  const evidence = selectQuestionEvidence(recipe, "Explain this step", "S20");
  assert.deepEqual(evidence.map((item) => item.evidenceId), ["I1", "I2", "S19", "S20", "S21"]);
  assert.equal(evidence[0].text, "400 g rice, cooked");
  assert.equal(evidence[3].text, recipe.instructions[19]);
});
test("legacy cooking methods map source steps only when unambiguous", () => {
  assert.equal(cookingSourceStep(recipe, recipe.instructions.slice(10, 15), 2), "S13");
  const repeated = { ...recipe, instructions: ["Mix", "Mix", "Finish"] };
  assert.equal(cookingSourceStep(repeated, ["Mix"], 0), undefined);
  assert.equal(cookingSourceStep(repeated, ["Mix", "Mix", "Finish"], 1), "S2");
  assert.equal(cookingSourceStep(recipe, ["Edited local step"], 0), undefined);
});
test("numbered source directions retain canonical evidence IDs after display normalization", () => {
  const source = { ...recipe, instructions: ["Stovetop instructions", "1. Rinse rice.", "Step 2) Simmer for 10 minutes.", "Oven", "1. Rinse rice.", "2. Bake for 20 minutes."] };
  const before = structuredClone(source);
  assert.equal(cookingSourceStep(source, ["Rinse rice.", "Simmer for 10 minutes."], 0), "S2");
  assert.equal(cookingSourceStep(source, ["Rinse rice.", "Simmer for 10 minutes."], 1), "S3");
  assert.equal(cookingSourceStep(source, ["Rinse rice.", "Bake for 20 minutes."], 0), undefined, "repeated source actions still need an unambiguous match");
  assert.equal(cookingSourceStep(source, ["Rinse rice.", "Bake for 20 minutes."], 1), "S6");
  assert.equal(cookingSourceStep(source, ["Edited rice instruction."], 0), undefined);
  assert.equal(recipeEvidence(source).find(row => row.evidenceId === "S3").text, "Step 2) Simmer for 10 minutes.");
  assert.deepEqual(source, before);
});
test("cosmetic numbering never resolves an ambiguous step, and exact matches keep priority", () => {
  const source = { ...recipe, instructions: ["1. Mix.", "2. Mix.", "3. Finish."] };
  assert.equal(cookingSourceStep(source, ["Mix."], 0), undefined);
  assert.equal(cookingSourceStep(source, ["2. Mix."], 0), "S2");
  assert.equal(cookingSourceStep(source, ["Mix.", "Mix.", "Finish."], 1), "S2");
  assert.equal(cookingSourceStep(source, ["Mix gently."], 0), undefined);
});
test("cooking focus uses the current canonical step unless a valid numbered step is requested", () => {
  assert.deepEqual(focusedCookingStep(recipe, "What does this mean?", "S20"), { evidenceId: "S20", number: 20, text: recipe.instructions[19] });
  for (const noun of ["step", "direction", "instruction"]) {
    assert.equal(focusedCookingStep(recipe, `Explain ${noun} #17`, "S20").evidenceId, "S17");
  }
  for (const [query, step] of [["Explain this", undefined], ["Explain this", "S0"], ["Explain step 99", "S20"], ["Explain step 0", "S20"]]) {
    assert.equal(focusedCookingStep(recipe, query, step), null);
  }
});
test("a numbered method question uses the displayed ordinal and retains its canonical source ID", () => {
  const source = { ...recipe, instructions: ["Stovetop", "1. Warm broth.", "2. Simmer rice.", "Oven", "1. Slice squash.", "2. Roast squash."] };
  const method = ["Slice squash.", "Roast squash."];
  const query = "What does step 2 mean?";
  const methodStep = cookingMethodStep(source, method, 0, "S5", query);
  assert.deepEqual(methodStep, { number: 2, evidenceId: "S6" });
  assert.deepEqual(focusedCookingStep(source, query, "S5", methodStep), { evidenceId: "S6", number: 2, text: source.instructions[5] });
  assert.deepEqual(cookingMethodStep(source, method, 1, "S6", "Explain this step."), methodStep);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S5", methodStep };
  assert.deepEqual(parseChefRequest({ query, context }).context.methodStep, methodStep);
  for (const modified of [{ number: 1, evidenceId: "S6" }, { number: 2, evidenceId: "I1" }]) {
    assert.throws(() => parseChefRequest({ query, context: { ...context, methodStep: modified } }), /numbered cooking step/);
  }
  assert.throws(() => parseChefRequest({ query: "Explain this step.", context }), /numbered cooking step/);
  const missing = cookingMethodStep(source, method, 1, "S6", "Explain step 3");
  assert.equal(missing.evidenceId, undefined);
  assert.equal(focusedCookingStep(source, "Explain step 3", "S6", missing), null);
  assert.equal(cookingMethodStep(source, ["Legacy directions"], 0, undefined, "What does the original recipe say?"), undefined);
});

test("reviewed technique definitions explain only verbs present in the focused source step", () => {
  const [boiling] = cookingTechniqueGuides("Boil the vegetables in water until cooked.", "What does this instruction mean?");
  assert.equal(boiling.term, "Boiling"); assert.match(boiling.explanation, /large bubbles/);
  assert.equal(boiling.sourceUrl, "https://en.wikibooks.org/wiki/Cookbook:Boiling");
  assert.equal(boiling.licenseUrl, "https://creativecommons.org/licenses/by-sa/4.0/");
  assert.doesNotMatch(boiling.explanation, /\d|minutes?|degrees?|tender|fork/);
  assert.equal(cookingTechniqueGuides("Simmer the stock.", "How do I do this?")[0].term, "Simmering");
  assert.deepEqual(cookingTechniqueGuides("Put bread in a bowl.", "Explain boiling"), []);
  assert.deepEqual(cookingTechniqueGuides("Simmer the stock.", "What does boiling mean?"), []);
  assert.deepEqual(cookingTechniqueGuides("Boil the vegetables.", "How long do I boil them?"), []);
});
test("only standalone meaning requests use reviewed definitions without generation", () => {
  for (const question of ["What does this instruction mean?", "Explain this source step.", "Please explain this step", "What does boiling mean?"]) assert.equal(isCookingMeaningQuestion(question), true, question);
  for (const question of ["What does this instruction mean, and how long does it take?", "Explain step 2", "How do I tell when it is cooked?", "Why boil instead of simmer?", "What does this instruction mean? Can I substitute rice?"]) assert.equal(isCookingMeaningQuestion(question), false, question);
});
test("step meanings retain every source action and do not turn source prohibitions into boiling advice", () => {
  for (const text of [
    "Do not boil the yogurt. Remove the pan from heat and stir it in gently.",
    "Add the cream and enough of the remaining asparagus cooking water to give the soup the consistency you want. Season to taste with salt, freshly ground black pepper, and cayenne pepper. Reheat gently over low heat, making sure not to let the soup boil.",
    "Heat thoroughly, but not to boiling.",
    "Do one of the following: Put on the lid, turn down the heat, and allow the potatoes to cook in their own steam until cooked through. A little extra water can be added if necessary, but as little as possible should be used. The potatoes should not boil. Put the spiced potatoes on a tray in a hot oven until cooked through.",
    "Don’t boil the milk; heat gently.",
  ]) {
    const step = { evidenceId: "S1", number: 1, text };
    const query = "What does this step mean?";
    const result = focusedCookingMeaningAnswer(step, query, cookingTechniqueGuides(text, query));
    assert.ok(result.startsWith(`Source step 1: ${text}`));
    assert.match(result, /This step says to avoid boiling/);
    assert.match(result, /The term reference describes that state: Boiling means/);
    assert.doesNotMatch(result, /Look for|curdl|because/);
  }
});
test("positive step meanings keep endpoints and standalone term meanings remain descriptive references", () => {
  const text = "Boil the potatoes until cooked through, then drain them and return the pan to low heat.";
  const step = { evidenceId: "S2", number: 2, text };
  const result = focusedCookingMeaningAnswer(step, "Explain this step", cookingTechniqueGuides(text, "Explain this step"));
  assert.ok(result.startsWith(`Source step 2: ${text}`));
  assert.match(result, /Term reference only/);
  assert.match(result, /large bubbles/);
  assert.doesNotMatch(result, /Look for|minutes?|fork/);
  const negative = { ...step, text: "Do not boil the milk." };
  const definition = focusedCookingMeaningAnswer(negative, "What does boiling mean?", cookingTechniqueGuides(negative.text, "What does boiling mean?"));
  assert.match(definition, /Do not boil the milk/);
  assert.match(definition, /Term reference only; follow the source instruction/);
  assert.match(definition, /Boiling means/);
  assert.doesNotMatch(definition, /Look for/);
  assert.equal(focusedCookingMeaningAnswer(step, "How long should I boil it?", cookingTechniqueGuides(text, "Explain this step")), undefined);
  assert.equal(focusedCookingMeaningAnswer(step, "Explain this step", []), undefined);
});
test("discussion and dinner context are bounded, typed and backward compatible", () => {
  assert.equal(parseChefRequest({ query: "Dinner" }).context, undefined);
  const request = parseChefRequest({ query: "Explain this step", context: { recipeId: "rice", targetDate: "2026-10-25", stepEvidenceId: "S20", kitchenRevision: 2 }, history: [{ role: "user", content: "Rice" }], refinements: ["without peanuts"] });
  assert.equal(request.context.stepEvidenceId, "S20");
  for (const extra of [{ history: Array(7).fill({ role: "user", content: "x" }) }, { history: [{ role: "system", content: "x" }] }, { context: { recipeId: "rice", targetDate: "2026-02-30" } }, { context: { servings: 0 } }, { context: { stepEvidenceId: "S1" } }, { context: { recipeId: "rice", unknown: true } }]) assert.throws(() => parseChefRequest({ query: "Rice", ...extra }));
});
test("Chef preserves full saved preference lists and rejects oversized exclusions instead of truncating them", () => {
  const values = Array.from({ length: 100 }, (_, index) => `ingredient ${index}`.padEnd(120, "x"));
  const profile = { allergies: values, dislikes: values, equipment: values, diet: "x".repeat(120), skillLevel: "x".repeat(120), budget: "x".repeat(120) };
  const parsed = parseChefRequest({ query: "Dinner", profile }).profile;
  for (const key of ["allergies", "dislikes", "equipment"]) assert.deepEqual(parsed[key], profile[key]);
  assert.deepEqual(parsed.diet, [profile.diet]);
  assert.equal(parsed.skillLevel, profile.skillLevel);
  assert.equal(parsed.budget, profile.budget);
  for (const key of ["allergies", "dislikes", "equipment", "diet"]) {
    for (const value of [[...values, "peanut"], ["x".repeat(121)], [42], "peanut"]) {
      if (key === "diet" && typeof value === "string") continue;
      assert.throws(() => parseChefRequest({ query: "Dinner", profile: { [key]: value } }), /profile\./);
    }
  }
});
test("readiness distinguishes preparation, partial quantities and unknown amounts", () => {
  const meal = { id: "dinner", date: "2026-10-25", recipeId: recipe.id, recipe, baseServings: 2, servings: 2, batches: 1, status: "planned", ingredientOverrides: {} };
  const pantry = [{ id: "raw", name: "rice", measure: "1 kg" }, { id: "cooked", name: "cooked rice", measure: "100 g" }, { id: "tomato", name: "tomatoes", measure: "2" }];
  const before = structuredClone(pantry);
  const result = mealReadiness(meal, pantry, "2026-10-25");
  assert.equal(result.coveredCount, 1); assert.equal(result.partialCount, 1);
  assert.equal(result.shopping[0].measure, "300 g");
  assert.match(result.shopping[0].preparationNote, /Cooked and uncooked/);
  assert.deepEqual(pantry, before);
});

test("question evidence normalizes cooking verbs without changing source text or ingredient identity", () => {
  const source = { ...recipe, instructions: recipe.instructions.map((text, index) => index === 19 ? "Bake in the oven for 30 minutes." : text) };
  const evidence = selectQuestionEvidence(source, "Which step mentions baking?");
  assert.ok(evidence.some((item) => item.evidenceId === "S20" && item.text === "Bake in the oven for 30 minutes."));
  assert.ok(!evidence.some((item) => item.evidenceId === "S1"));
});

test("follow-up paraphrases retrieve timing, temperature, and doneness evidence", () => {
  const source = { ...recipe, instructions: recipe.instructions.map((text, index) => index === 19 ? "Preheat to 180°C. Bake for 25–30 minutes until golden." : text) };
  for (const query of ["What heat should I use?", "How hot should the oven be?", "How long should it stay there?", "How can I tell it is done?"]) {
    const evidence = selectQuestionEvidence(source, query);
    assert.ok(evidence.some((item) => item.evidenceId === "S20"), query);
    assert.ok(!evidence.some((item) => item.evidenceId === "S1"), query);
  }
});
test("explicit step questions keep source IDs and weak matches fall back to available context", () => {
  for (const noun of ["step", "direction", "instruction"]) assert.deepEqual(selectQuestionEvidence(recipe, `What does ${noun} 17 say?`).filter((item) => item.evidenceId.startsWith("S")).map((item) => item.evidenceId), ["S16", "S17", "S18"]);
  assert.equal(selectQuestionEvidence(recipe, "Why is this technique useful?").length, 32);
  const huge = { ...recipe, instructions: recipe.instructions.map((text) => text + " Original source wording.".repeat(50)) };
  assert.ok(selectQuestionEvidence(huge, "Why is this technique useful?").length < 32);
});

test("pantry amount notes accepted by kitchen storage also remain valid Chef inputs", () => {
  const note = "Amount unknown; check the opened package before planning. ".repeat(2);
  const request = parseChefRequest({ query: "Dinner", pantry: [{ name: "rice", quantity: note }] });
  assert.equal(request.pantry[0].quantity, note.trim());
});

test("Chef accepts 121–500 pantry rows and names up to the kitchen's 200-character limit without truncation", () => {
  for (const count of [121, 250, 500]) {
    const pantry = Array.from({ length: count }, (_, index) => ({ name: `Ingredient ${index} `.padEnd(121 + index % 80, "x"), quantity: "Amount unknown; check the package. ".repeat(4).trim() }));
    assert.deepEqual(parseChefRequest({ query: "Dinner", pantry }).pantry, pantry);
    assert.deepEqual(parseChefRequest({ query: "Dinner", pantry: pantry.map(item => item.name) }).pantry, pantry.map(({ name }) => ({ name })));
  }
  for (const pantry of [Array(501).fill("rice"), ["x".repeat(201)], [{ name: "x".repeat(201) }], [{ name: "rice", quantity: "x".repeat(161) }], [{ name: "rice", unit: "x".repeat(41) }]]) {
    assert.throws(() => parseChefRequest({ query: "Dinner", pantry }), /pantry/);
  }
});

test("Chef pantry projection preserves physical amounts and notes but excludes zero and past-date stock", () => {
  const pantry = [
    { id: "rice", name: "rice", measure: "1 kg", useBy: "2026-10-25" },
    { id: "notes", name: "beans", measure: "  An opened bag; weigh before cooking.  " },
    { id: "package", name: "tomato", measure: "2 cans" },
    { id: "missing", name: "salt", measure: "" },
    { id: "empty", name: "oil", measure: "0 ml" },
    { id: "past", name: "milk", measure: "1 l", useBy: "2026-10-24" },
  ];
  const before = structuredClone(pantry);
  assert.deepEqual(chefPantryProjection(pantry, "2026-10-25"), pantry.slice(0, 4).map(item => ({ name: item.name, quantity: item.measure })));
  assert.deepEqual(chefPantryProjection(pantry, "2026-10-26"), pantry.slice(1, 4).map(item => ({ name: item.name, quantity: item.measure })));
  assert.deepEqual(pantry, before);
});

test("cooking readiness uses today's physical stock without changing saved dates, amounts or version meanings", async () => {
  const saved = { ...createPlannedMeal("2026-11-03", recipe), id: "saved", ingredientOverrides: { "0": "250 g" } };
  const reserved = { ...saved, id: "other", date: "2026-11-02" };
  const stock = { pantry: [{ id: "rice", name: "cooked rice", measure: "250 g", useBy: "2026-10-25" }, { id: "tomato", name: "tomato", measure: "2" }], meals: [reserved], targetDate: saved.date, today: "2026-10-25" };
  const before = structuredClone({ saved, stock });
  const hash = await chefMealHash(saved), fingerprint = plannedDinnerFingerprint(saved);
  assert.equal(chefMealReadiness(saved, stock, "cooking").coveredCount, 2);
  assert.equal(chefMealReadiness(saved, stock, "planning").coveredCount, 0);
  assert.deepEqual({ saved, stock }, before);
  assert.equal(await chefMealHash(saved), hash);
  assert.equal(plannedDinnerFingerprint(saved), fingerprint);
  assert.equal(await chefMealHash({ ...saved, date: stock.today }), hash, "meal versions still ignore scheduling dates");
  assert.equal(plannedDinnerFingerprint({ ...saved, date: stock.today }), fingerprint);
  assert.notEqual(await chefMealHash({ ...saved, servings: 8 }), hash);
  assert.notEqual(plannedDinnerFingerprint({ ...saved, servings: 8 }), fingerprint);
});

test("a saved citrus dinner and a new suggestion see their respective fruit reservations", () => {
  const saved = createPlannedMeal("2026-11-03", { ...recipe, ingredients: [{ name: "lemon juice", measure: "2 tbsp" }] });
  const later = createPlannedMeal("2026-11-04", { ...recipe, ingredients: [{ name: "lemon", measure: "1" }] });
  const stock = { pantry: [{ id: "fruit", name: "lemon", measure: "1" }], meals: [later], today: saved.date, targetDate: saved.date };
  assert.equal(chefMealReadiness(saved, stock, "planning", true).citrusReviews[0].availableCount, 1);
  assert.equal(chefMealReadiness(saved, stock, "planning").citrusReviews, undefined);
  const bottled = { ...stock, meals: [{ ...saved, id: "later", date: later.date }],
    pantry: [...stock.pantry, { id: "bottle", name: "bottled lemon juice", measure: "1 tbsp" }] };
  assert.equal(chefMealReadiness(saved, bottled, "planning", true).citrusReviews[0].lines[0].remaining, "15 ml");
  const zested = chefPantryProjection([{ ...stock.pantry[0], zestedCount: 1 }], saved.date);
  assert.match(zested[0].quantity, /1 already zested, available for juice/);
});

test("saved chickpea meals use the chronological reservation and carry their choice into both dinner versions", async () => {
  const sourceName = "150 g of dry or 500 g of cooked chickpeas";
  const meal = createPlannedMeal("2026-11-03", { ...recipe, servings: 6, ingredients: [{ name: sourceName, measure: "" }] });
  const baseVersion = [meal.recipeId, meal.recipe, meal.planningIngredients, null, meal.baseServings, meal.servings, meal.batches, meal.ingredientOverrides];
  assert.equal(plannedDinnerFingerprint(meal), JSON.stringify(baseVersion));
  const oldHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([meal.id, ...baseVersion])));
  assert.equal(await chefMealHash(meal), Buffer.from(oldHash).toString("hex"));
  const choose = form => ({ ...meal, chickpeaChoices: [{ ingredientIndex: 0, sourceName, form }] });
  const dry = choose("dry"), cooked = choose("cooked");
  assert.notEqual(await chefMealHash(dry), await chefMealHash(cooked));
  assert.notEqual(plannedDinnerFingerprint(dry), plannedDinnerFingerprint(cooked));
  const stock = { pantry: [{ id: "dry", name: "dry chickpeas", measure: "150 g" }, { id: "bare", name: "chickpeas", measure: "500 g" }],
    meals: [{ ...dry, date: "2026-11-04", id: "later" }], targetDate: dry.date, today: dry.date };
  assert.equal(chefMealReadiness(dry, stock, "planning", true).coveredCount, 1);
  assert.equal(chefMealReadiness(dry, stock, "planning").coveredCount, 0);
  assert.equal(chefMealReadiness(cooked, stock, "planning", true).coveredCount, 0);
});

test("a saved canned chickpea dinner gets the same size-specific reservation as its weekly row", () => {
  const sourceName = "cooked chickpeas (garbanzo beans), drained or 1 can (15 ounces) chickpeas, rinsed and drained";
  const meal = createPlannedMeal("2026-11-03", { ...recipe, ingredients: [{ name: sourceName, measure: "2 cups" }] });
  const selected = { ...meal, chickpeaChoices: [{ ingredientIndex: 0, sourceName, form: "canned" }] };
  const stock = { pantry: [{ id: "can", name: "canned chickpeas (15 oz)", measure: "1 can" }],
    meals: [{ ...selected, id: "later", date: "2026-11-04" }], targetDate: meal.date, today: meal.date };
  assert.equal(chefMealReadiness(selected, stock, "planning", true).coveredCount, 1);
  assert.equal(chefMealReadiness(selected, stock, "planning").coveredCount, 0);
  const unsized = { ...stock, pantry: [{ ...stock.pantry[0], name: "canned chickpeas" }] };
  assert.equal(chefMealReadiness(selected, unsized, "planning", true).coveredCount, 0);
});

test("planning previews apply portions while preserving final overrides and cooking uses the saved meal", () => {
  const saved = { id: "saved", date: "2026-10-25", recipeId: recipe.id, recipe, baseServings: 2, servings: 2, batches: 1, status: "planned", ingredientOverrides: { "0": "250 g" } };
  const before = structuredClone(saved);
  const preview = chefMealPreview(saved, { purpose: "planning", targetDate: "2026-10-26", servings: 4 });
  assert.equal(preview.servings, 4); assert.equal(preview.date, "2026-10-26");
  assert.deepEqual(preview.ingredientOverrides, { "0": "250 g" });
  assert.strictEqual(chefMealPreview(saved, { purpose: "cooking", servings: 8 }), saved);
  assert.deepEqual(saved, before);
  const batches = { ...saved, baseServings: null, servings: null };
  assert.equal(chefMealPreview(batches, { batches: 2 }).batches, 2);
  assert.equal(chefMealPreview(batches, { servings: 4 }).servings, null);
  assert.throws(() => parseChefRequest({ query: "Dinner", context: { purpose: "unknown" } }));
});

test("saved amount answers use final overrides, scale source amounts, and retain source IDs", () => {
  const source = { ...recipe, ingredients: [{ name: "pasta", measure: "400 g" }, { name: "milk", measure: "100 ml" }], servings: 4 };
  const meal = { recipeId: source.id, recipe: source, baseServings: 4, servings: 2, batches: 1, ingredientOverrides: { "1": "80 ml" } };
  const before = structuredClone(meal);
  const answer = planningQuantityAnswer(meal, "How much pasta and milk do I need for this saved dinner?");
  assert.equal(answer.answerStatus, "answered");
  assert.deepEqual(answer.planningFacts.map(row => [row.ingredientIndex, row.measure, row.basis, row.sourceEvidenceId]), [[0, "200 g", "source_scaled", "I1"], [1, "80 ml", "saved_override", "I2"]]);
  assert.deepEqual(meal, before);
  for (const query of ["How much pasta does this dinner need?", "How much pasta do we need?"]) assert.equal(planningQuantityAnswer(meal, query).planningFacts[0].measure, "200 g", query);
  assert.equal(planningQuantityAnswer({ ...meal, ingredientOverrides: { "1": "a splash" } }, "How much milk?").answerStatus, "needs_clarification");
  assert.equal(planningQuantityAnswer({ ...meal, baseServings: null, servings: null, batches: 2 }, "How much pasta?").planningFacts[0].measure, "800 g");
});
test("amount lookup keeps preparation state, longest names and unknown ingredients distinct", () => {
  const meal = { recipeId: "rice", recipe: { ...recipe, ingredients: [{ name: "rice", measure: "100 g" }, { name: "rice vinegar", measure: "20 ml" }] }, baseServings: 2, servings: 2, batches: 1, ingredientOverrides: {} };
  assert.deepEqual(planningQuantityAnswer(meal, "How much rice vinegar?").planningFacts.map(row => row.ingredientIndex), [1]);
  for (const query of ["How much cooked rice?", "How much rice, cooked?", "How much soy sauce?", "Tell me ingredient amounts: cooked rice"]) {
    const answer = planningQuantityAnswer(meal, query);
    assert.equal(answer.answerStatus, "needs_clarification", query); assert.deepEqual(answer.planningFacts, []);
  }
  assert.equal(planningQuantityAnswer(meal, "How much rice and soy sauce do I need?").answerStatus, "needs_clarification");
  assert.equal(planningQuantityAnswer(meal, "What are the ingredient amounts?").planningFacts.length, 2);
  for (const query of ["How much pasta?", "What are the ingredient amounts?"]) assert.equal(isPlanningQuantityQuestion(query), true);
  for (const query of ["How much pasta does the original source use?", "How much milk should I heat?", "How many minutes do I boil it?", "How much pasta and why?", "How much milk can I use instead?"]) assert.equal(isPlanningQuantityQuestion(query), false, query);
});

test("mixed amount and cooking questions keep their entire request on the evidence path", () => {
  for (const query of [
    "How much pasta do I need, and how do I cook it?",
    "How much pasta do I need, and should it be drained?",
    "How much rice do I need? Is it rinsed first?",
    "How much rice do I need; explain the next step.",
    "How much milk for the next instruction?",
    "How much milk for here?",
    "How much milk for now?",
    "How much milk goes in now for this dinner?",
    "How much milk for this step in my saved dinner now?",
    "How much milk is in my saved dinner now, and when do I add it?",
    "How much rice do I need, could it be rinsed first?",
    "How much milk do I need, then stir it in?",
    "How much pasta do I need, help me get it tender?",
    "How much milk do I need and I want it without lumps?",
    "How much milk do I need\nand I want it without lumps?",
  ]) assert.equal(isPlanningQuantityQuestion(query), false, query);
  for (const query of ["How much pasta and milk do I need for this saved dinner?", "How much cooked rice do we need?", "What are all the ingredient amounts?"]) assert.equal(isPlanningQuantityQuestion(query), true, query);
});

test("plain-English meaning requests explain the prohibited boiling state without inventing a cause", () => {
  const step = { evidenceId: "S1", number: 1, text: "Heat thoroughly, but not to boiling." };
  const answer = focusedCookingMeaningAnswer(step, "Explain this step in plain English.", cookingTechniqueGuides(step.text, "Explain this step in plain English."));
  assert.ok(answer.includes(step.text)); assert.match(answer, /says to avoid boiling/); assert.match(answer, /large bubbles/);
  assert.doesNotMatch(answer, /curdl|because|Look for/);
  const conditional = { ...step, text: "If the water is not boiling yet, turn up the heat until it boils." };
  assert.doesNotMatch(focusedCookingMeaningAnswer(conditional, "Explain this step simply.", cookingTechniqueGuides(conditional.text, "Explain this step simply.")), /says to avoid boiling/);
  const positive = { ...step, text: "Do not drain the beans, but bring to a boil." };
  assert.doesNotMatch(focusedCookingMeaningAnswer(positive, "Explain this step simply.", cookingTechniqueGuides(positive.text, "Explain this step simply.")), /says to avoid boiling/);
});

const routeRecipe = { ...recipe, id: "test:rice", title: "Rice dinner", image: null, category: "Dinner", cuisine: "", tags: [],
  source: { name: "Test", url: "https://example.invalid" }, ingredients: [{ name: "rice", measure: "200 g" }], instructions: ["Stir the rice."] };
const today = "2026-10-25";
function savedDinner(date, overrides = {}) {
  return { ...createPlannedMeal(date, routeRecipe), id: `dinner:${date}`, ingredientOverrides: { "0": "250 g" }, ...overrides };
}
async function savedContext(meal, overrides = {}) {
  return { purpose: "cooking", recipeId: meal.recipeId, recipeHash: await chefRecipeHash(meal.recipe), mealHash: await chefMealHash(meal),
    mealDate: meal.date, mealId: meal.id, kitchenRevision: 7, targetDate: meal.date, today, ...overrides };
}
function chefHarness(t, state, source = routeRecipe, onGeneration) {
  const document = { revision: 7, state, updatedAt: null }, prompts = [];
  kitchenFixture.document = document; kitchenFixture.reads = 0;
  catalogFixture.records = [{ recipe: source, contentHash: "fixture" }];
  t.mock.method(globalThis, "fetch", async (_url, request) => {
    const body = JSON.parse(request.body), text = body.messages.find(item => item.role === "user").content;
    const offset = text.indexOf("\n\n{");
    prompts.push({ text, data: JSON.parse(offset === -1 ? text : text.slice(offset + 2)), schema: body.format });
    const reply = onGeneration?.(document, prompts.length);
    if (reply) return Response.json({ message: { content: JSON.stringify(reply) } });
    return Response.json({ error: "Provider deliberately offline in context tests" }, { status: 503 });
  });
  return { document, prompts, async ask(context, pantry = [{ name: "client-only", quantity: "999 kg" }], query = "Can I cook this dinner with my pantry?", history) {
    const response = await POST(new Request("http://localhost/api/chef", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, provider: "ollama", context, pantry, history }) }));
    return { status: response.status, body: await response.json() };
  } };
}
function kitchenState(pantry, meals = []) {
  return { schemaVersion: 2, pantry, meals: Object.fromEntries(meals.map(meal => [meal.date, meal])), shoppingChecked: {}, migratedLegacy: false };
}

test("a legacy cooking request resolves its source ID in the selected method", async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "carrots", measure: "2" }, { name: "milk", measure: "200 ml" }],
    instructions: ["Oven:", "Slice the carrots into rounds.", "Stovetop:", "Dice the carrots into cubes.", "Add 50 ml milk.", "Add 150 ml milk."] };
  const meal = createPlannedMeal(today, source);
  const h = chefHarness(t, kitchenState([], [meal]), source);
  const context = await savedContext(meal, { stepEvidenceId: "S4" });
  const reply = await h.ask(context, [], "How should I cut the carrots?");
  assert.equal(reply.status, 200);
  assert.equal(reply.body.answerStatus, "answered");
  assert.match(reply.body.answer, /Step 1.*Dice the carrots/);
  assert.deepEqual(reply.body.sourceFacts.map(fact => fact.evidenceId), ["I1", "S4"]);
  const earlier = await h.ask(context, [], "What do I do in step 2?");
  assert.match(earlier.body.answer, /Slice the carrots into rounds/);
  assert.deepEqual(earlier.body.sourceFacts.map(fact => fact.evidenceId), ["S2"]);
  const milkContext = { ...context, stepEvidenceId: "S5" };
  const amount = await h.ask(milkContext, [], "How much milk goes in now?");
  const rest = await h.ask(milkContext, [], "What about the rest?", [
    { role: "user", content: "How much milk goes in now?" }, { role: "assistant", content: amount.body.answer },
  ]);
  assert.match(rest.body.answer, /step 3: Add 150 ml milk/i);
  assert.ok(rest.body.sourceFacts.some(fact => fact.evidenceId === "S6"));
  assert.equal(h.prompts.length, 0);
});

for (const [instruction, status] of [
  ["Whisk 50 ml of milk with the cornstarch.", "answered"],
  ["Whisk some of the milk with the cornstarch.", "unsupported"],
]) test(`step-scoped ingredient quantities use the selected direction: ${instruction}`, async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "milk", measure: "200 ml" }, { name: "cornstarch", measure: "10 g" }],
    instructions: [instruction, "Stir in the remaining milk."] };
  const meal = { ...createPlannedMeal(today, source), ingredientOverrides: { "0": "300 ml" } };
  const h = chefHarness(t, kitchenState([], [meal]), source);
  const context = await savedContext(meal, { stepEvidenceId: "S1", methodStep: { number: 1, evidenceId: "S1" } });
  for (const query of ["How much milk for this step?", "How much milk is used in this step?", "How much milk do I need for this step?"]) {
    const { body } = await h.ask(context, [], query);
    assert.equal(body.answerStatus, status, query);
    assert.ok(body.answer.includes(instruction), query);
    assert.equal(body.planningFacts[0].measure, "300 ml");
    assert.equal(body.planningFacts[0].basis, "saved_override");
    assert.deepEqual(body.sourceFacts.map(fact => fact.evidenceId), ["I1", "S1"]);
    assert.match(body.answer, /saved dinner total: 300 ml milk for the whole dinner/i);
    if (status === "unsupported") assert.match(body.answer, /no measured amount of milk for this step/i);
  }
  const { body: total } = await h.ask(context, [], "How much milk do I need for this dinner?");
  assert.equal(total.answerKind, "planning_quantities");
  assert.equal(total.planningFacts[0].measure, "300 ml");
  assert.equal(h.prompts.length, 0);
});

test("explicit dinner totals stay available offline when the cook asks about the saved amount now", async t => {
  const meal = savedDinner(today);
  const h = chefHarness(t, kitchenState([], [meal]));
  for (const context of [await savedContext(meal, { purpose: "planning" }), await savedContext(meal, { stepEvidenceId: "S1" })]) {
    for (const query of [
      "How much rice is in my saved dinner now?",
      "How much rice is in the whole dinner here?",
      "Now how much rice do I need for this dinner?",
    ]) {
      const { body } = await h.ask(context, [], query);
      assert.equal(body.answerKind, "planning_quantities", query);
      assert.equal(body.planningFacts[0].measure, "250 g", query);
    }
  }
  assert.equal(h.prompts.length, 0);
});

test("reserved ingredient clarification cites the selected addition and the matching earlier direction offline", async t => {
  const source = { ...routeRecipe, title: "Noodles", instructions: [
    "Oven:", "Reserve 3 cups of broth.", "Stovetop:", "Set aside 1 cup of pasta water.",
    "Reserve ½ cup of broth.", "Add ¼ cup of reserved pasta water and 2 tablespoons of reserved broth to the sauce.",
  ] };
  const meal = createPlannedMeal(today, source);
  const h = chefHarness(t, kitchenState([], [meal]), source);
  const context = await savedContext(meal, { stepEvidenceId: "S6", methodStep: { number: 3, evidenceId: "S6" } });
  const query = "How much of that?";
  const { body } = await h.ask(context, [], query);
  assert.equal(body.answerStatus, "needs_clarification");
  assert.match(body.answer, /pasta water.*broth/i);
  const history = [{ role: "user", content: query }, { role: "assistant", content: body.answer }];
  for (const [name, amount, evidenceId] of [["Broth", /2 tablespoons.*broth.*½ cup/i, "S5"], ["Pasta water", /¼ cup.*pasta water.*1 cup/i, "S4"]]) {
    const reply = await h.ask(context, [], name, history);
    assert.equal(reply.body.answerStatus, "answered");
    assert.match(reply.body.answer, amount);
    assert.doesNotMatch(reply.body.answer, /3 cups/);
    assert.deepEqual(reply.body.sourceFacts.map(fact => fact.evidenceId), ["S6", evidenceId]);
    assert.deepEqual(reply.body.chefChanges, []);
    assert.deepEqual(reply.body.recommendations, []);
  }
  assert.equal(h.prompts.length, 0);
});

test("a follow-up cannot turn plain water into more pasta water than was reserved", async t => {
  const source = { ...routeRecipe, title: "Noodles", ingredients: [{ name: "water", measure: "2 cups" }],
    instructions: ["Reserve 1 cup of pasta water.", "Add 2 cups of water to the pan."] };
  const h = chefHarness(t, kitchenState([]), source);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S2", methodStep: { number: 2, evidenceId: "S2" }, kitchenRevision: 7, today };
  const { body } = await h.ask(context, [], "How much of that goes in now?", [
    { role: "user", content: "How much pasta water should I save?" }, { role: "assistant", content: source.instructions[0] },
  ]);
  assert.equal(body.answerStatus, "needs_clarification", body.answer);
  assert.doesNotMatch(body.answer, /cups?/i);
  assert.deepEqual(body.chefChanges, []);
  assert.equal(h.prompts.length, 0);
});

test("a restored dinner can ask about unchanged ingredients regardless of JSON field order", async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "carrots", measure: "2" }], instructions: ["Slice the carrots into rounds."] };
  const snapshot = { ...source, ingredients: source.ingredients.map(({ name, measure }) => ({ measure, name })) };
  const saved = createPlannedMeal(today, snapshot);
  const backup = { backupVersion: 1, exportedAt: "2026-10-25T00:00:00.000Z", state: kitchenState([], [saved]) };
  const { state } = parseKitchenBackup(JSON.stringify(backup));
  const h = chefHarness(t, state, source);
  const context = await savedContext(state.meals[today], { stepEvidenceId: "S1", methodStep: { number: 1, evidenceId: "S1" } });
  const result = await h.ask(context, [], "How should I cut the carrots?");
  assert.equal(result.status, 200);
  assert.equal(result.body.answerStatus, "answered");
  assert.match(result.body.answer, /rounds/);
  catalogFixture.records = [{ recipe: { ...source, ingredients: [{ name: "carrots", measure: "3" }] }, contentHash: "changed" }];
  const changed = await h.ask(context, [], "How should I cut the carrots?");
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, "context_changed");
});

test("step help uses the displayed Everyday directions for legacy dinners across catalog versions", async t => {
  const original = EVERYDAY_RECIPES.find(recipe => recipe.id === "everyday-tomato-eggs-toast");
  const current = { ...original, id: `rag-chef-starters:${original.id}` };
  const previous = { ...current, instructions: [...LEGACY_EVERYDAY_DIRECTIONS[original.id]] };
  // A JSON backup can write the same ingredient fields in a different order.
  const restored = { ...previous, ingredients: previous.ingredients.map(({ name, measure }) => ({ measure, name })) };
  const saved = { ...createPlannedMeal(today, restored), servings: 4 };
  const before = structuredClone(saved);
  assert.equal(await chefRecipeHash(previous), await chefRecipeHash(current));
  assert.equal(await chefRecipeHash(restored), await chefRecipeHash(current));
  assert.notEqual(await chefRecipeHash({ ...restored, ingredients: [...restored.ingredients].reverse() }), await chefRecipeHash(current));
  assert.notEqual(await chefMealHash(saved), await chefMealHash({ ...saved, recipe: current }));
  assert.equal(cookingSourceStep(previous, previous.instructions, 2), "S3");
  assert.equal(cookingSourceStep(previous, previous.instructions.slice(2, 3), 0), undefined);
  for (const catalogRecipe of [previous, current]) {
    const harness = chefHarness(t, kitchenState([], [saved]), catalogRecipe);
    const result = await harness.ask(await savedContext(saved, { stepEvidenceId: "S3" }), [], "Explain this step.");
    assert.equal(result.status, 200, result.body.error?.message);
    const evidence = result.body.sourceFacts.find(fact => fact.evidenceId === "S3");
    assert.equal(evidence?.fact, current.instructions[2]);
    assert.match(evidence.fact, /one shallow well per egg/i);
    assert.deepEqual(result.body.recipes[0], catalogRecipe);
    assert.equal(recipeEvidenceExcerpt({ ...result.body, answerStatus: "unverified", sourceFacts: [] }, result.body.recipes[0]), evidence.fact);
    assert.deepEqual(saved, before);
  }
  const changed = chefHarness(t, kitchenState([], [saved]), previous, () => {
    catalogFixture.records = [{ recipe: current, contentHash: "revised" }];
  });
  const stale = await changed.ask(await savedContext(saved));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, "context_changed");
});

for (const useBy of [today, "2026-11-04"]) test(`early cross-week cooking ignores planned reservations and uses stock eligible today (use-by ${useBy})`, async t => {
  const saved = savedDinner("2026-11-03");
  const others = [savedDinner(today, { ingredientOverrides: { "0": "500 g" } }), savedDinner("2026-11-02", { ingredientOverrides: { "0": "500 g" } })];
  const state = kitchenState([{ id: "rice", name: "rice", measure: "500 g", useBy }], [saved, ...others]);
  const before = structuredClone(state), hash = await chefMealHash(saved), fingerprint = plannedDinnerFingerprint(saved);
  const harness = chefHarness(t, state);
  const context = await savedContext(saved, { targetDate: "2026-11-10", servings: 8, stepEvidenceId: "S1" });
  const { status, body } = await harness.ask(context);
  assert.equal(status, 200);
  assert.equal(body.readinessByRecipeId[saved.recipeId].coveredCount, 1);
  assert.deepEqual(body.readinessByRecipeId[saved.recipeId].shopping, []);
  assert.deepEqual(body.resolvedContext, context);
  assert.equal(harness.prompts.length, 1);
  const prompt = harness.prompts[0];
  assert.equal(prompt.data.focusedCookingStep.evidenceId, "S1", "exercise the focused cooking prompt too");
  assert.deepEqual(prompt.data.pantry, [{ name: "rice", quantity: "500 g" }]);
  assert.deepEqual(prompt.data.retrievedRecipes[0].pantryMatch, ["rice"]);
  assert.equal(prompt.data.savedDinnerAmounts[0].measure, "250 g", "cooking ignores requested preview servings");
  assert.match(prompt.data.pantryContextWarning, /physical pantry stock on 2026-10-25, without virtual reservations/);
  assert.ok(body.warnings.includes(prompt.data.pantryContextWarning));
  assert.match(prompt.text, /before planned reservations, not unreserved balances/);
  assert.deepEqual(state, before);
  assert.equal(await chefMealHash(saved), hash); assert.equal(plannedDinnerFingerprint(saved), fingerprint);
});

test("cooking without dinner.today falls back to localDate rather than the saved future date", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const actualToday = localDate(), saved = savedDinner(addDateDays(actualToday, 10));
  const harness = chefHarness(t, kitchenState([{ id: "rice", name: "rice", measure: "250 g", useBy: actualToday }], [saved]));
  const context = await savedContext(saved); delete context.today;
  const result = await harness.ask(context);
  assert.equal(result.status, 200);
  assert.equal(result.body.readinessByRecipeId[saved.recipeId].coveredCount, 1);
  assert.ok(result.body.warnings.some(warning => warning.includes(`physical pantry stock on ${actualToday}`)));
  assert.equal(result.body.resolvedContext.mealDate, saved.date);
  assert.equal(result.body.resolvedContext.targetDate, saved.date);
});

test("planning retains the target date's week allocation while the model sees physical on-hand amounts", async t => {
  const saved = savedDinner("2026-10-27"), targetDate = "2026-11-03";
  const state = kitchenState([
    { id: "rice", name: "rice", measure: "500 g", useBy: targetDate },
    { id: "early", name: "milk", measure: "1 l", useBy: "2026-11-02" },
    { id: "zero", name: "oil", measure: "0 ml" },
  ], [saved, savedDinner("2026-10-26", { ingredientOverrides: { "0": "500 g" } }), savedDinner("2026-11-02", { ingredientOverrides: { "0": "300 g" } })]);
  const before = structuredClone(state), harness = chefHarness(t, state);
  const context = await savedContext(saved, { purpose: "planning", targetDate });
  const result = await harness.ask(context);
  assert.equal(result.status, 200);
  assert.equal(result.body.readinessByRecipeId[saved.recipeId].partialCount, 1);
  assert.equal(result.body.readinessByRecipeId[saved.recipeId].shopping[0].measure, "50 g");
  const prompt = harness.prompts[0];
  assert.deepEqual(prompt.data.pantry, [{ name: "rice", quantity: "500 g" }], "raw on-hand stock is not the 200 g reservation balance");
  assert.match(prompt.data.pantryContextWarning, /Planning availability is checked for 2026-11-03.*target week \(2026-11-02 to 2026-11-08\)/);
  assert.match(prompt.data.pantryContextWarning, /before reservations, not unreserved quantities/);
  assert.ok(result.body.warnings.includes(prompt.data.pantryContextWarning));
  assert.deepEqual(result.body.resolvedContext, context);
  assert.deepEqual(state, before);
});

test("new planning previews still replace only the unlocked planned target slot", async t => {
  const targetDate = "2026-11-03", slot = savedDinner(targetDate, { ingredientOverrides: { "0": "500 g" } });
  const harness = chefHarness(t, kitchenState([{ id: "rice", name: "rice", measure: "500 g" }], [slot]));
  const context = { purpose: "planning", recipeId: routeRecipe.id, kitchenRevision: 7, today, targetDate };
  const replacement = await harness.ask(context);
  assert.equal(replacement.status, 200);
  assert.equal(replacement.body.readinessByRecipeId[routeRecipe.id].coveredCount, 1);
  slot.locked = true;
  const protectedSlot = await harness.ask(context);
  assert.equal(protectedSlot.status, 200);
  assert.equal(protectedSlot.body.readinessByRecipeId[routeRecipe.id].missingCount, 1);
});

for (const count of [121, 250, 500]) test(`saved pantry remains authoritative for retrieval and generation with ${count} long-name rows`, async t => {
  const pantry = Array.from({ length: count }, (_, index) => ({ id: `stock:${index}`, name: `Ingredient ${index} `.padEnd(200, "x"), measure: index === count - 1 ? "2 cans" : "  Unknown amount; weigh the opened package before cooking.  " }));
  const source = { ...routeRecipe, ingredients: [{ name: pantry.at(-1).name, measure: "100 g" }] };
  const state = kitchenState(pantry), before = structuredClone(state), harness = chefHarness(t, state, source);
  const submitted = pantry.map(item => ({ name: item.name, quantity: "1000 kg" })); submitted[0].name = "client-only";
  const result = await harness.ask({ purpose: "planning", recipeId: source.id, kitchenRevision: 7, today, targetDate: today }, submitted);
  assert.equal(result.status, 200);
  assert.equal(harness.prompts.length, 1);
  const prompt = harness.prompts[0];
  assert.deepEqual(prompt.data.pantry, pantry.map(item => ({ name: item.name, quantity: item.measure })));
  assert.deepEqual(prompt.data.retrievedRecipes[0].pantryMatch, [pantry.at(-1).name]);
  assert.equal(result.body.readinessByRecipeId[source.id].coveredCount, 0, "package counts are not converted to mass");
  assert.equal(result.body.readinessByRecipeId[source.id].reviewCount, 1);
  assert.match(prompt.text, /Preserve raw amount notes as unknown amounts; never invent package-content, mass-to-volume or cooked-to-raw conversions/);
  assert.deepEqual(state, before);
});

test("unplanned cooking uses physical stock even when another locked dinner reserves it", async t => {
  const reservation = savedDinner("2026-11-03", { locked: true });
  const state = kitchenState([{ id: "rice", name: "rice", measure: "250 g" }], [reservation]);
  const before = structuredClone(state), harness = chefHarness(t, state);
  const result = await harness.ask({ purpose: "cooking", recipeId: routeRecipe.id, kitchenRevision: 7, today, targetDate: reservation.date });
  assert.equal(result.status, 200);
  assert.equal(result.body.readinessByRecipeId[routeRecipe.id].coveredCount, 1);
  assert.equal(result.body.readinessByRecipeId[routeRecipe.id].missingCount, 0);
  assert.equal(result.body.resolvedContext.mealDate, undefined);
  assert.match(harness.prompts[0].data.pantryContextWarning, /without virtual reservations/);
  assert.deepEqual(state, before);
});

test("authoritative empty kitchens do not fall back to a submitted pantry", async t => {
  const harness = chefHarness(t, null);
  const result = await harness.ask({ purpose: "cooking", recipeId: routeRecipe.id, kitchenRevision: 7, today, targetDate: "2026-11-03" }, [{ name: "rice", quantity: "500 g" }]);
  assert.equal(result.status, 200);
  assert.deepEqual(harness.prompts[0].data.pantry, []);
  assert.deepEqual(harness.prompts[0].data.retrievedRecipes[0].pantryMatch, []);
  assert.equal(result.body.readinessByRecipeId[routeRecipe.id].missingCount, 1);
});

test("stale kitchen revisions and meal hashes still reject before generation", async t => {
  const saved = savedDinner("2026-11-03"), state = kitchenState([{ id: "rice", name: "rice", measure: "500 g" }], [saved]);
  const before = structuredClone(state), harness = chefHarness(t, state);
  const staleRevision = await harness.ask(await savedContext(saved, { kitchenRevision: 6 }));
  assert.equal(staleRevision.status, 409); assert.equal(staleRevision.body.error.code, "kitchen_changed");
  const staleMeal = await harness.ask(await savedContext(saved, { mealHash: await chefMealHash({ ...saved, servings: 8 }) }));
  assert.equal(staleMeal.status, 409); assert.equal(staleMeal.body.error.code, "context_changed");
  assert.equal(harness.prompts.length, 0);
  assert.deepEqual(state, before);
});

test("a kitchen revision change during the answer still rejects the result", async t => {
  const saved = savedDinner("2026-11-03"), state = kitchenState([{ id: "rice", name: "rice", measure: "500 g" }], [saved]);
  const before = structuredClone(state), harness = chefHarness(t, state, routeRecipe, document => { document.revision++; });
  const result = await harness.ask(await savedContext(saved));
  assert.equal(result.status, 409); assert.equal(result.body.error.code, "context_changed");
  assert.equal(harness.prompts.length, 1); assert.equal(kitchenFixture.reads, 2);
  assert.deepEqual(state, before);
});

const observationRecipe = {
  ...routeRecipe, id: "test:crepe", title: "Buckwheat crepe",
  ingredients: [{ name: "buckwheat batter", measure: "60 ml" }],
  instructions: [
    "Spread the batter in a warm skillet.",
    "Check the surface. If it is matte, lift the crepe onto a plate. If it is glossy, cook for 15 seconds and check again.",
  ],
};
const observationHistory = [
  { role: "user", content: "Can I take the crepe out yet?" },
  { role: "assistant", content: "Check the surface. What does it look like?" },
];

async function askObservation(t, query, choices, changeDuringReview = false) {
  const meal = createPlannedMeal(today, observationRecipe);
  const h = chefHarness(t, kitchenState([], [meal]), observationRecipe, (document, call) => {
    if (changeDuringReview && call === 2) document.revision++;
    return { choice: choices[call - 1] };
  });
  const context = await savedContext(meal, { stepEvidenceId: "S2", methodStep: { number: 2, evidenceId: "S2" } });
  const result = await h.ask(context, [], query, observationHistory);
  assert.deepEqual(h.prompts.map(prompt => prompt.data.task), ["match_cooking_observation", "verify_cooking_observation"]);
  const [draft, review] = h.prompts;
  assert.deepEqual(review.schema, draft.schema);
  for (const prompt of h.prompts) {
    assert.ok(prompt.text.includes(query));
    assert.ok(prompt.text.includes(observationHistory[1].content));
  }
  return result;
}

test("a short observation selects one action only when both readings agree despite reversed options", async t => {
  for (const [query, choices, expected, contrary] of [
    ["It looks dull.", ["A", "B"], /lift the crepe onto a plate/i, /cook|15 seconds/i],
    ["It looks shiny.", ["B", "A"], /cook for 15 seconds and check again/i, /lift|plate/i],
  ]) {
    const { status, body } = await askObservation(t, query, choices);
    assert.equal(status, 200);
    assert.equal(body.answerStatus, "answered");
    assert.match(body.answer, expected);
    assert.doesNotMatch(body.answer, contrary);
    assert.deepEqual(body.sourceFacts, [{ recipeId: observationRecipe.id, evidenceId: "S2", fact: observationRecipe.instructions[1] }]);
    assert.deepEqual(body.chefChanges, []);
    assert.deepEqual(body.recommendations, []);
  }
});

test("disagreement or uncertainty asks about the two cues without directing either action", async t => {
  for (const choices of [["A", "A"], ["A", "unclear"]]) {
    const { status, body } = await askObservation(t, "It looks different.", choices);
    assert.equal(status, 200);
    assert.equal(body.answerStatus, "needs_clarification");
    assert.match(body.answer, /matte/i);
    assert.match(body.answer, /glossy/i);
    assert.match(body.answer, /\?$/);
    assert.doesNotMatch(body.answer, /lift|cook|15 seconds/i);
    assert.deepEqual(body.chefChanges, []);
  }
});

test("a matching cue cannot extend cooking past the step's total limit", async t => {
  const limit = "Stop after 90 seconds total.";
  const step = observationRecipe.instructions[1] + " " + limit;
  const source = { ...observationRecipe, instructions: [observationRecipe.instructions[0], step] };
  const meal = createPlannedMeal(today, source);
  const h = chefHarness(t, kitchenState([], [meal]), source, (_document, call) => ({ choice: call % 2 ? "B" : "A" }));
  const context = await savedContext(meal, { stepEvidenceId: "S2", methodStep: { number: 2, evidenceId: "S2" } });
  for (const [query, expected, prior = observationHistory[0].content] of [
    ["Still glossy after 90 seconds total.", "answered"],
    ["Still glossy.", "answered", "I cooked it for 90 seconds total. Is it done?"],
    ["Still glossy.", "answered", "I cooked it for 90 seconds total, is it done?"],
    ["Still glossy.", "answered", "I've hit the time limit, should I stop?"],
    ["Still glossy.", "needs_clarification", "I cooked it for 90 seconds. Is it done?"],
    ["It's shiny and I've reached the time limit.", "answered"],
    ["Still glossy after 15 more seconds.", "needs_clarification"],
    ["Still glossy after a minute and a half.", "needs_clarification"],
    ["It hasn't reached the time limit but is shiny.", "needs_clarification"],
  ]) {
    const { status, body } = await h.ask(context, [], query, [{ role: "user", content: prior }, observationHistory[1]]);
    assert.equal(status, 200);
    assert.equal(body.answerStatus, expected);
    assert.ok(body.answer.startsWith(limit), body.answer);
    if (expected === "answered") assert.equal(body.answer, limit);
    else assert.match(body.answer, /total\?$/);
    assert.doesNotMatch(body.answer, /cook for|15 seconds|check again/i);
    assert.deepEqual(body.sourceFacts, [{ recipeId: source.id, evidenceId: "S2", fact: step }]);
  }
});

test("a question from a different step cannot trigger the observation matcher", async t => {
  const meal = createPlannedMeal(today, observationRecipe);
  const h = chefHarness(t, kitchenState([], [meal]), observationRecipe);
  const context = await savedContext(meal, { stepEvidenceId: "S2", methodStep: { number: 2, evidenceId: "S2" } });
  const history = [observationHistory[0], { ...observationHistory[1], stepEvidenceId: "S1" }];
  const result = await h.ask(context, [], "It looks glossy.", history);
  assert.equal(result.status, 200);
  assert.ok(h.prompts.length > 0);
  assert.ok(h.prompts.every(prompt => prompt.data.task !== "match_cooking_observation"));
});

test("a kitchen change during observation review invalidates the selected action", async t => {
  const { status, body } = await askObservation(t, "It looks dull.", ["A", "B"], true);
  assert.equal(status, 409);
  assert.equal(body.error.code, "context_changed");
});

test("focused cooking answers the action's time and cue even when generation is offline", async t => {
  const source = { ...routeRecipe, instructions: ["Simmer the rice for 11 minutes, until the liquid is absorbed.", "Rest for 3 minutes."] };
  const h = chefHarness(t, kitchenState([], []), source);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S1", kitchenRevision: 7, today };
  for (const [query, detail] of [
    ["How long do I simmer it?", /^Simmer for 11 minutes, until the liquid is absorbed\.$/],
    ["How do I know when it is ready?", /^Continue until the liquid is absorbed\.$/],
    ["How long do I simmer it, and how do I know when it is ready?", /11 minutes.*liquid is absorbed/is],
    ["How many calories per serving, and how long do I simmer it?", /nutrition.*11 minutes/is],
  ]) {
    const { body } = await h.ask(context, [], query);
    assert.equal(body.answerStatus, "answered", query);
    assert.match(body.answer, detail);
    assert.deepEqual(body.sourceFacts.map(f => f.evidenceId), ["S1"]);
    assert.deepEqual(body.recommendations, []);
    assert.equal(body.cookingTechniques, undefined, query);
    assert.equal(body.cookingTip, undefined);
    assert.equal(h.prompts.length, 0, query);
  }
});

test("short timing follow-ups cite only the current simmer and never borrow the rest time", async t => {
  for (const timed of [true, false]) {
    const step = `Simmer the sauce${timed ? " for 8–10 minutes" : ""}. Rest for 5 minutes.`;
    const source = { ...routeRecipe, instructions: [step] };
    const h = chefHarness(t, kitchenState([], []), source);
    const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S1", kitchenRevision: 7, today };
    const question = "What do I do with the sauce?";
    const first = await h.ask(context, [], question);
    assert.equal(first.body.answer, step);
    const history = [{ role: "user", content: question }, { role: "assistant", content: first.body.answer }];
    for (const query of ["And for how long?", "How many minutes do I give it?"]) {
      const { body } = await h.ask(context, [], query, history);
      assert.equal(body.answerStatus, timed ? "answered" : "unsupported", query);
      assert.match(body.answer, timed ? /simmer for 8–10 minutes/i : /does not specify how long to simmer the sauce/i);
      assert.doesNotMatch(body.answer, /5 minutes/);
      assert.deepEqual(body.sourceFacts.map(({ evidenceId, fact }) => [evidenceId, fact]), [["S1", step]]);
      assert.equal(body.timings.generationMs, 0);
      assert.equal(body.timings.verificationMs, 0);
      assert.equal(h.prompts.length, 0);
    }
  }
});

test("focused cooking states a missing bake duration and never borrows the rest time", async t => {
  const source = { ...routeRecipe, instructions: ["Bake until golden. Rest for 10 minutes."] };
  const h = chefHarness(t, kitchenState([], []), source);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S1", kitchenRevision: 7, today };
  const { body } = await h.ask(context, [], "How long do I bake it?");
  assert.equal(body.answerStatus, "unsupported");
  assert.match(body.answer, /(?:no|does not|doesn.t).*?(?:duration|time|minutes)/i);
  assert.match(body.answer, /until golden/i);
  assert.match(body.answer, /rest for 10 minutes/i);
  assert.doesNotMatch(body.answer, /bake (?:for )?10 minutes|suggestions/i);
  assert.equal(body.sourceFacts[0].fact, source.instructions[0]);
  assert.equal(h.prompts.length, 0);
});

test("short stove questions use factual verification and a step-specific provider fallback", async t => {
  const source = { ...routeRecipe, instructions: ["Warm the rice gently. Do not let it boil."] };
  const h = chefHarness(t, kitchenState([], []), source);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S1", kitchenRevision: 7, today };
  for (const query of ["Should I cover it", "Why not boil the rice?"]) {
    const { body } = await h.ask(context, [], query);
    assert.deepEqual(body.recommendations, []);
    assert.doesNotMatch(body.answer, /suggestions|open a recipe/i);
    assert.match(body.answer, /step|direction/i);
    assert.equal(body.sourceFacts[0].fact, source.instructions[0]);
    assert.match(h.prompts.at(-1).text, /Explain the user's question about the focused cooking step/);
  }
  const { body } = await h.ask(context, [], "Explain this step");
  assert.match(body.cookingInstruction, /not let it boil|avoid boiling/i);
  assert.doesNotMatch(body.cookingInstruction, /large bubbles/);
  assert.equal(body.cookingTechniques[0].term, "Boiling");
});

test("compound cooking help retains the known detail when a second question cannot be checked", async t => {
  const source = { ...routeRecipe, instructions: ["Simmer the rice for 11 minutes."] };
  const h = chefHarness(t, kitchenState([], []), source);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S1", kitchenRevision: 7, today };
  const { body } = await h.ask(context, [], "How long do I simmer it, and why does it foam?");
  assert.equal(h.prompts[0]?.data.request, "why does it foam?");
  assert.equal(body.answerStatus, "unverified");
  assert.match(body.answer, /^Simmer for 11 minutes\./);
  assert.match(body.answer, /couldn.t check|could not verify/i);
  assert.equal(body.answer.match(/11 minutes/g)?.length, 1);
  assert.deepEqual(body.sourceFacts.map(f => f.evidenceId), ["S1"]);
  const repeated = await h.ask(context, [], "How long do I simmer it, and how long does it take?");
  assert.equal(repeated.body.answer, "Simmer for 11 minutes.");
  assert.equal(h.prompts.length, 1, "both duration questions have already been answered");
});

test("method help distinguishes original step measures from final saved dinner totals", async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "rice", measure: "200 g" }, { name: "milk", measure: "100 ml" }],
    instructions: ["Stovetop:", "Add the rice and stir.", "Oven:", "Rinse the rice.", "Pour in 100 ml milk."] };
  const saved = { ...createPlannedMeal(today, source), ingredientOverrides: { "1": "175 ml" } };
  const h = chefHarness(t, kitchenState([], [saved]), source);
  const context = await savedContext(saved, { stepEvidenceId: "S5", methodStep: { number: 2, evidenceId: "S5" } });
  for (const query of ["What do I do in step 2?", "What does step 2 mean?", "How much milk is needed for step 2?"]) {
    const { body } = await h.ask(context, [], query);
    assert.match(body.answer, /original direction.*100 ml milk/is);
    assert.match(body.cookingInstruction ?? body.answer, /saved dinner total.*175 ml.*milk/is);
    assert.equal(body.planningFacts[0].measure, "175 ml");
    assert.equal(body.sourceFacts.find(f => f.evidenceId === "S5").fact, source.instructions[4]);
    assert.equal(body.cookingTip, undefined);
    assert.equal(h.prompts.length, 0);
  }
  const { body } = await h.ask(context, [], "How much rice do I need, and when do I add it?");
  assert.equal(body.planningFacts[0].measure, "200 g");
  assert.match(body.answer, /does not (?:say|specify|state|establish)|couldn.t (?:find|identify)/i);
  assert.doesNotMatch(body.answer, /Add the rice and stir/i);
  assert.ok(!body.sourceFacts.some(f => f.evidenceId === "S2"));
  assert.equal(h.prompts.length, 0);
  const whole = await h.ask(context, [], "How much rice do I need, and when do I add it in the whole recipe?");
  assert.ok(whole.body.sourceFacts.some(f => f.evidenceId === "S2"));
  const scoped = await h.ask(context, [], "How much milk do I need, and when do I add it?");
  assert.match(scoped.body.answer, /175 ml.*Source step 2: Pour in 100 ml milk.*whole dinner/is);
  const fallback = await h.ask(context, [], "Should I pour it quickly?");
  assert.equal(fallback.body.answerStatus, "unverified");
  assert.match(fallback.body.answer, /original direction.*100 ml milk.*saved dinner total.*175 ml milk/is);
  assert.ok(fallback.body.sourceFacts.some(f => f.evidenceId === "I2"));
});

test("a divided amount remains source evidence alongside the scaled total and technique lead", async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "milk", measure: "200 ml" }],
    instructions: ["Boil 50 ml milk gently.", "Stir in the remaining milk."] };
  const saved = { ...createPlannedMeal(today, source), servings: 4 };
  const h = chefHarness(t, kitchenState([], [saved]), source);
  const context = await savedContext(saved, { stepEvidenceId: "S1", methodStep: { number: 1, evidenceId: "S1" } });
  const { body } = await h.ask(context, [], "What does this step mean?");
  assert.equal(body.answerKind, "cooking_technique");
  assert.match(body.cookingInstruction, /original direction.*boil 50 ml milk.*saved dinner total.*400 ml milk/is);
  assert.doesNotMatch(body.cookingInstruction, /boil (?:100|400) ml/i);
  assert.match(body.cookingInstruction, /does not specify a separate amount for this step/);
  assert.equal(body.sourceFacts[0].fact, source.instructions[0]);
  assert.equal(body.cookingTip, undefined);
  const original = await h.ask(context, [], "How much milk does the original recipe use?");
  assert.match(original.body.answer, /200 ml milk/i);
  assert.doesNotMatch(original.body.answer, /400 ml/);
  const unchangedMeal = { ...saved, servings: saved.baseServings };
  const plain = chefHarness(t, kitchenState([], [unchangedMeal]), source);
  const same = await plain.ask(await savedContext(unchangedMeal, { stepEvidenceId: "S1" }), [], "What does this step mean?");
  assert.doesNotMatch(same.body.cookingInstruction, /saved dinner total/i);
  assert.equal(plain.prompts.length, 0);
});

test("a short ingredient reply completes Chef's cutting clarification in the selected recipe", async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "carrots", measure: "2" }, { name: "onion", measure: "1" }],
    instructions: ["Slice the carrots into rounds and dice the onion."] };
  const h = chefHarness(t, kitchenState([]), source);
  const context = { purpose: "planning", recipeId: source.id, kitchenRevision: 7, today };
  const query = "how should i cut the";
  const first = await h.ask(context, [], query);
  assert.equal(first.body.answerStatus, "needs_clarification");
  const history = [{ role: "user", content: query }, { role: "assistant", content: first.body.answer }];
  const { body } = await h.ask(context, [], "the onion", history);
  assert.equal(body.answerKind, "recipe_guidance");
  assert.equal(body.answerStatus, "answered");
  assert.match(body.cookingTip, /strips.*cubes/i);
  assert.deepEqual(body.sourceFacts.map(fact => fact.evidenceId), ["I2", "S1"]);
  assert.deepEqual(body.recommendations, []);
  assert.equal(h.prompts.length, 0);
});

test("an unpunctuated water-order question in recipe discussion retains source facts and the boiling reference", async t => {
  const source = { ...routeRecipe, instructions: ["Bring the water to a boil.", "Add the rice."],
    ingredients: [...routeRecipe.ingredients, { name: "water", measure: "1 l" }] };
  const h = chefHarness(t, kitchenState([]), source);
  const { body } = await h.ask({ purpose: "planning", recipeId: source.id, kitchenRevision: 7, today }, [], "should i boil the water before");
  assert.equal(body.answerKind, "recipe_guidance");
  assert.equal(body.answerStatus, "answered");
  assert.match(body.answer, /yes/i);
  assert.deepEqual(body.sourceFacts.map(fact => fact.fact), source.instructions);
  assert.match(body.cookingTechniques[0].explanation, /bubbles/);
  assert.deepEqual(body.recommendations, []);
  assert.equal(h.prompts.length, 0);
});

test("clarifying the ingredient preserves the cook's requested technique when the recipe gives no cut", async t => {
  const source = { ...routeRecipe, ingredients: [{ name: "carrots", measure: "2" }, { name: "onion", measure: "1" }],
    instructions: ["Warm the vegetables in the pan."] };
  const h = chefHarness(t, kitchenState([]), source);
  const context = { purpose: "planning", recipeId: source.id, kitchenRevision: 7, today };
  const query = "How do I dice them?";
  const { body: first } = await h.ask(context, [], query);
  assert.equal(first.answerStatus, "needs_clarification");
  const { body } = await h.ask(context, [], "the onion", [
    { role: "user", content: query }, { role: "assistant", content: first.answer },
  ]);
  assert.equal(body.answerStatus, "unsupported");
  assert.deepEqual(body.sourceFacts.map(fact => fact.evidenceId), ["I2"]);
  assert.match(body.cookingTip, /strips.*cubes/i);
  assert.equal(h.prompts.length, 0);
});

test("naming the ingredient after a water-order clarification preserves a genuine source gap", async t => {
  const source = { ...routeRecipe, instructions: ["Cook the rice in water until tender."] };
  const h = chefHarness(t, kitchenState([]), source);
  const context = { purpose: "planning", recipeId: source.id, kitchenRevision: 7, today };
  const query = "should i boil the water before";
  const { body: first } = await h.ask(context, [], query);
  assert.equal(first.answerStatus, "needs_clarification");
  const { body } = await h.ask(context, [], "before adding the rice", [
    { role: "user", content: query }, { role: "assistant", content: first.answer },
  ]);
  assert.equal(body.answerStatus, "unsupported");
  assert.deepEqual(body.sourceFacts.map(fact => fact.fact), source.instructions);
  assert.equal(body.cookingTechniques, undefined);
  assert.equal(h.prompts.length, 0);
});

test("sauce follow-ups use the active method's increment and the cook's latest observation offline", async t => {
  const step = "Stir in 2 teaspoons of reserved pasta water at a time until the sauce coats the spoon.";
  const source = { ...routeRecipe, title: "Pasta sauce", ingredients: [{ name: "reserved pasta water", measure: "100 ml" }],
    instructions: ["Oven:", "Add 4 tablespoons of cream.", "Stovetop:", step, "Serve the pasta."] };
  const h = chefHarness(t, kitchenState([]), source);
  const context = { purpose: "cooking", recipeId: source.id, stepEvidenceId: "S4", methodStep: { number: 1, evidenceId: "S4" }, kitchenRevision: 7, today };
  const history = [];
  for (const [query, expected] of [
    ["My sauce is too thick. What should I do?", /2 teaspoons of reserved pasta water.*coat/i],
    ["I stirred in one spoonful and it's still too thick.", /spoonful.*2 (?:more )?teaspoons of reserved pasta water.*check/i],
    ["It coats the spoon now. More?", /stop adding|no more/i],
  ]) {
    const { status, body } = await h.ask(context, [], query, history);
    assert.equal(status, 200);
    assert.equal(body.answerStatus, "answered", body.answer);
    assert.match(body.answer, expected);
    assert.doesNotMatch(body.answer, /tablespoon|cream|100 ml/i);
    if (query.startsWith("It coats")) assert.doesNotMatch(body.answer, /teaspoon|stir in/i);
    assert.deepEqual(body.sourceFacts, [{ recipeId: source.id, evidenceId: "S4", fact: step }]);
    assert.deepEqual(body.chefChanges, []);
    assert.deepEqual(body.recommendations, []);
    history.push({ role: "user", content: query }, { role: "assistant", content: body.answer });
  }
  assert.equal(h.prompts.length, 0);
});
