import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const loader = await createSourceLoader({ name: "chef-planning-answer" });
after(loader.dispose);
const { originalIngredientAnswer, planningIngredientStepAnswer, planningQuantityAnswer, savedTotalsForDirection } = await loader.import("app/lib/chef-planning-answer");
const recipe = (ingredients, instructions = []) => ({ id: "pasta", title: "Pasta", ingredients, instructions, servings: 4 });
const source = recipe([{ name: "any small pasta", measure: "400 g" }, { name: "milk", measure: "200 ml" }, { name: "Salt", measure: "" }], [
  "Cook the pasta as directed on the packaging. Drain.",
  "Combine the eggs, milk, salt, and pepper in a mixing bowl.",
  "Bake at 200°C for 30 minutes.",
]);
const dinner = { recipeId: source.id, recipe: source, baseServings: 4, servings: 2, batches: 1, ingredientOverrides: { "1": "80 ml" } };

test("a resting time range does not trigger saved potato totals, but a stated potato quantity does", () => {
  const potatoes = recipe([{ name: "potatoes", measure: "400 g" }]);
  const meal = { ...dinner, recipe: potatoes, ingredientOverrides: {} };
  for (const range of ["5 to 10", "5 – 10", "5–10"]) {
    const direction = `Bake the potatoes. Rest for ${range} minutes.`;
    assert.deepEqual(savedTotalsForDirection(meal, potatoes, direction), [], direction);
  }
  for (const amount of ["0.4 kg", "1/2 kg"]) {
    const direction = `Bake ${amount} of potatoes. Rest for 5 to 10 minutes.`;
    assert.deepEqual(savedTotalsForDirection(meal, potatoes, direction).map(fact => fact.measure), ["200 g"], direction);
  }
});

test("Chef keeps the original garlic preparation and uses the saved clove count for the dinner", () => {
  const direction = "When the oil is hot, add the garlic and sauté until fragrant, about a minute.";
  const line = { name: "garlic cloves, minced", measure: "2" };
  const frittata = recipe([line], ["Heat the olive oil in the skillet.", direction]);
  const saved = { ...dinner, recipe: frittata, ingredientOverrides: {} };
  for (const subject of ["garlic", "garlic cloves", "cloves of garlic"]) {
    const original = originalIngredientAnswer(frittata, `How many ${subject} does the original recipe use?`);
    assert.equal(original?.answer, "Original recipe ingredient: 2 garlic cloves, minced.");
    assert.equal(original.evidenceId, "I1");
    const planned = planningQuantityAnswer(saved, `How many ${subject} do I need?`);
    assert.equal(planned.answerStatus, "answered");
    assert.equal(planned.planningFacts[0].measure, "1 clove");
  }
  const override = { ...saved, ingredientOverrides: { "0": "3 cloves" } };
  const mixed = planningIngredientStepAnswer(override, frittata, "How many cloves of garlic do I need, and when do I add it?");
  assert.equal(mixed?.planningFacts[0].basis, "saved_override");
  assert.equal(mixed.planningFacts[0].measure, "3 cloves");
  assert.deepEqual(mixed.sourceStep, { evidenceId: "S2", number: 2, text: direction });
  assert.equal(planningIngredientStepAnswer(override, frittata, "How many garlic cloves and when do I add them?")?.sourceStep.text, direction);
  assert.equal(planningIngredientStepAnswer(override, { ...frittata, instructions: ["When the oil is hot, do not add the garlic."] },
    "How many garlic cloves and when do I add them?"), undefined);
});

test("garlic clove questions distinguish incompatible units, different products, and ambiguous entries", () => {
  const query = "How many cloves of garlic do I need?";
  for (const line of [
    { name: "minced garlic", measure: "1 tbsp" }, { name: "garlic", measure: "1 head" },
    { name: "bulb garlic, minced", measure: "1" }, { name: "garlic", measure: "2" },
  ]) {
    const value = recipe([line]);
    const original = originalIngredientAnswer(value, query);
    assert.equal(original?.answerStatus, "unsupported", line.name);
    assert.ok(original.answer.includes(`${line.measure} ${line.name}`));
    assert.equal(planningQuantityAnswer({ ...dinner, recipe: value }, query).answerStatus, "needs_clarification");
  }
  for (const name of ["garlic powder", "garlic paste", "garlic salt", "garlic oil", "cloves"]) {
    const value = recipe([{ name, measure: "1 tsp" }]);
    assert.equal(originalIngredientAnswer(value, query), undefined, name);
    assert.deepEqual(planningQuantityAnswer({ ...dinner, recipe: value }, query).planningFacts, [], name);
  }
  const fresh = { name: "garlic, crushed", measure: "1 clove" };
  const value = recipe([fresh]);
  assert.equal(originalIngredientAnswer(value, "How many grams of garlic does the recipe use?")?.answerStatus, "unsupported");
  assert.equal(planningQuantityAnswer({ ...dinner, recipe: value }, "How many grams of garlic do I need?").answerStatus, "needs_clarification");
  assert.equal(planningQuantityAnswer({ ...dinner, recipe: value, ingredientOverrides: { "0": "2 tsp" } }, query).answerStatus, "needs_clarification");
  const both = recipe([fresh, { name: "garlic, minced", measure: "2 cloves" }]);
  assert.equal(originalIngredientAnswer(both, query), undefined);
  assert.equal(planningQuantityAnswer({ ...dinner, recipe: both }, query).answerStatus, "needs_clarification");
  const ranged = recipe([{ name: "garlic cloves, minced", measure: "1–2" }]);
  assert.equal(originalIngredientAnswer(ranged, query)?.answer, "Original recipe ingredient: 1–2 garlic cloves, minced.");
  assert.equal(planningQuantityAnswer({ ...dinner, recipe: ranged }, query).answerStatus, "needs_clarification");
});

test("Chef distinguishes the original chickpea alternatives from the amounts for a saved dinner", () => {
  const sourceName = "150 g of dry or 500 g of cooked chickpeas";
  const stew = { ...recipe([{ name: sourceName, measure: "" }]), servings: 6 };
  const pending = { ...dinner, recipe: stew, baseServings: 6, servings: 3, ingredientOverrides: {} };
  for (const name of ["chickpeas", "dry chickpeas", "cooked chickpeas"]) {
    const original = originalIngredientAnswer(stew, `How much ${name} does the original recipe use?`);
    assert.deepEqual(original, { answer: `Original recipe ingredient: ${sourceName}.`, answerStatus: "answered", evidenceId: "I1" });
    const review = planningQuantityAnswer(pending, `How much ${name} do I need?`);
    assert.equal(review.answerStatus, "needs_clarification");
    assert.match(review.answer, /75 g dry chickpeas or 250 g cooked chickpeas/);
    assert.equal(review.planningFacts[0].needsReview, true);
  }
  for (const [form, measure] of [["dry", "75 g"], ["cooked", "250 g"]]) {
    const meal = { ...pending, chickpeaChoices: [{ ingredientIndex: 0, sourceName, form }] };
    const saved = planningQuantityAnswer(meal, "How much chickpeas do I need?");
    assert.equal(saved.answerStatus, "answered");
    assert.deepEqual([saved.planningFacts[0].name, saved.planningFacts[0].measure], [`${form} chickpeas`, measure]);
    assert.doesNotMatch(saved.answer, / or /);
  }
  assert.equal(originalIngredientAnswer(stew, "How much chickpea flour?"), undefined);
  const splitSource = { ...stew, ingredients: [{ measure: "150 g", name: "of dry or 500 g of cooked chickpeas" }] };
  assert.equal(originalIngredientAnswer(splitSource, "How much chickpeas does the original recipe use?").answer,
    `Original recipe ingredient: ${sourceName}.`);
});

test("Garbanzo Bean Stew answers distinguish source cups and 15 oz cans from the saved dinner choice", () => {
  const line = { name: "cooked chickpeas (garbanzo beans), drained or 1 can (15 ounces) chickpeas, rinsed and drained", measure: "2 cups" };
  const stew = recipe([line]);
  const pending = { ...dinner, recipe: stew, servings: 2, ingredientOverrides: {} };
  for (const subject of ["garbanzo beans", "cooked chickpeas", "cans of chickpeas"]) {
    assert.equal(originalIngredientAnswer(stew, `How many ${subject} does the original recipe use?`).answer,
      `Original recipe ingredient: ${line.measure} ${line.name}.`);
    const review = planningQuantityAnswer(pending, `How many ${subject} do I need?`);
    assert.equal(review.answerStatus, "needs_clarification");
    assert.match(review.answer, /1 cup cooked or 0.5 cans \(15 oz\)/);
  }
  const saved = { ...pending, chickpeaChoices: [{ form: "canned", ingredientIndex: 0, sourceName: line.name }] };
  const [fact] = planningQuantityAnswer(saved, "How many cans of garbanzo beans do I need?").planningFacts;
  assert.deepEqual([fact.name, fact.measure, fact.basis], ["canned chickpeas (15 oz)", "0.5 cans", "source_scaled"]);
  for (const [unit, gap] of [["grams", "weight"], ["cups", "volume"]]) {
    const answer = planningQuantityAnswer(saved, `How many ${unit} of canned chickpeas do I need?`);
    assert.equal(answer.answerStatus, "needs_clarification");
    assert.ok(answer.answer.includes(`no drained ${gap}`));
  }
  assert.deepEqual(planningQuantityAnswer(saved, "How many cooked chickpeas do I need?").planningFacts, []);
  assert.deepEqual(planningQuantityAnswer(pending, "How much dry chickpeas?").planningFacts, []);
  assert.equal(originalIngredientAnswer(stew, "How much dry chickpeas?"), undefined);
});

test("Chef quotes the recipe's pasta serving and shows its equivalent only for source-scaled dinner amounts", () => {
  const name = "serving uncooked pasta (⅔ cup / 75 g / 2.6 oz) (suggestion: whole wheat linguine)";
  const row = { name, measure: "1" };
  const value = recipe([row]);
  const saved = { ...dinner, recipe: value, servings: 4, planningIngredients: [row], ingredientOverrides: {} };
  for (const subject of ["pasta", "whole wheat linguine"]) {
    const query = `How much ${subject}?`;
    assert.deepEqual(originalIngredientAnswer(value, query), {
      answer: `Original recipe ingredient: 1 ${name}.`, answerStatus: "answered", evidenceId: "I1",
    });
    for (const [meal, measure, alternative, basis] of [
      [saved, "75 g", "⅔ cup", "source_scaled"],
      [{ ...saved, servings: 8 }, "150 g", "320 ml", "source_scaled"],
      [{ ...saved, ingredientOverrides: { 0: "1 cup" } }, "240 ml", undefined, "saved_override"],
      [{ ...saved, personalAmountIndices: [0], planningIngredients: [{ name, measure: "75 g" }] }, "75 g", undefined, "personal_scaled"],
    ]) {
      const answer = planningQuantityAnswer(meal, query);
      assert.equal(answer.answerStatus, "answered");
      assert.equal(answer.planningFacts.length, 1);
      const [fact] = answer.planningFacts;
      assert.deepEqual([fact.measure, fact.alternativeMeasure, fact.basis], [measure, alternative, basis]);
      assert.ok(answer.answer.includes(alternative ? `${measure} or ${alternative}` : measure));
      if (!alternative) assert.doesNotMatch(answer.answer, / or /);
    }
  }
  assert.equal(originalIngredientAnswer(value, "How much cooked linguine?"), undefined);
  assert.deepEqual(saved.planningIngredients, [row]);
});

test("Chef identifies a rice or couscous question by its source product and preserves the dinner amount", () => {
  for (const [product, category, measure, scaled] of [
    ["instant rice", "rice", "1 cup", "120 ml"],
    ["converted rice", "rice", "2 cups", "240 ml"],
    ["instant couscous", "couscous", "2 cups", "240 ml"],
  ]) {
    const value = recipe([{ name: product, measure }]);
    const meal = { ...dinner, recipe: value, ingredientOverrides: {} };
    for (const subject of [category, product, `dry ${category}`, `uncooked ${product}`]) {
      assert.deepEqual(originalIngredientAnswer(value, `How much ${subject} does the original recipe use?`), {
        answer: `Original recipe ingredient: ${measure} ${product}.`, answerStatus: "answered", evidenceId: "I1",
      });
      const saved = planningQuantityAnswer(meal, `How much ${subject} do I need?`);
      assert.equal(saved.answerStatus, "answered");
      assert.deepEqual(saved.planningFacts.map(row => [row.name, row.measure, row.sourceEvidenceId]), [[product, scaled, "I1"]]);
    }
    for (const subject of [`cooked ${category}`, `cooked ${product}`, "rice vinegar", "rice flour"]) {
      assert.deepEqual(planningQuantityAnswer(meal, `How much ${subject}?`).planningFacts, []);
      assert.equal(originalIngredientAnswer(value, `How much ${subject}?`), undefined);
    }
  }
});

test("a generic rice direction needs exactly one rice ingredient and quotes its actual instruction", () => {
  const direction = "Mix in black beans, corn, tomatoes, salsa, rice, water, and taco seasoning. Simmer until done.";
  const line = { name: "instant rice", measure: "1 cup" };
  const value = recipe([line], [direction]);
  const meal = { ...dinner, recipe: value, ingredientOverrides: { "0": "100 ml" } };
  const query = "How much instant rice do I need, and when do I add the rice?";
  const addition = planningIngredientStepAnswer(meal, value, query);
  assert.deepEqual(addition?.sourceStep, { number: 1, evidenceId: "S1", text: direction });
  assert.equal(addition.planningFacts[0].measure, "100 ml");
  assert.equal(addition.planningFacts[0].basis, "saved_override");
  for (const other of ["rice", "brown rice", "basmati rice", "converted rice", "cooked rice", "cooked instant rice"]) {
    const two = recipe([line, { name: other, measure: "2 cups" }], [direction]);
    const planned = { ...meal, recipe: two };
    assert.equal(planningQuantityAnswer(planned, "How much rice?").answerStatus, "needs_clarification", other);
    assert.equal(originalIngredientAnswer(two, "How much rice?"), undefined, other);
    assert.equal(planningIngredientStepAnswer(planned, two, query), undefined, other);
    assert.equal(planningIngredientStepAnswer(planned, two, "How much dry instant rice, and when do I add it?"), undefined, other);
  }
  for (const other of ["rice flour", "rice vinegar", "rice noodles"]) {
    const two = recipe([line, { name: other, measure: "2 cups" }], [direction]);
    assert.equal(planningIngredientStepAnswer({ ...meal, recipe: two }, two, query)?.sourceStep.text, direction);
  }
});

test("a question naming dry or cooked rice only returns that preparation", () => {
  const cooked = { name: "cooked converted rice", measure: "2 cups" };
  const value = recipe([{ name: "instant rice", measure: "1 cup" }, cooked]);
  const meal = { ...dinner, recipe: value, ingredientOverrides: {} };
  for (const [subject, evidenceId] of [["uncooked rice", "I1"], ["dry rice", "I1"], ["cooked rice", "I2"]]) {
    assert.deepEqual(planningQuantityAnswer(meal, `How much ${subject}?`).planningFacts.map(row => row.sourceEvidenceId), [evidenceId]);
    assert.equal(originalIngredientAnswer(value, `How much ${subject}?`)?.evidenceId, evidenceId);
  }
  const onlyCooked = recipe([cooked], ["Add rice to thicken the sauce."]);
  assert.equal(originalIngredientAnswer(onlyCooked, "How much dry rice?"), undefined);
  assert.equal(originalIngredientAnswer(onlyCooked, "Why add dry rice?"), undefined);
  assert.deepEqual(planningQuantityAnswer({ ...meal, recipe: onlyCooked }, "How much uncooked rice?").planningFacts, []);
});

test("a generic pasta amount identifies a unique recipe line and keeps its source measure and saved portions", () => {
  assert.deepEqual(originalIngredientAnswer(source, "How much pasta does the recipe use?"), {
    answer: "Original recipe ingredient: 400 g any small pasta.", answerStatus: "answered", evidenceId: "I1",
  });
  const saved = planningQuantityAnswer(dinner, "How much pasta do I need?");
  assert.equal(saved.answerStatus, "answered");
  assert.deepEqual(saved.planningFacts, [{ recipeId: source.id, ingredientIndex: 0, sourceEvidenceId: "I1",
    name: "any small pasta", measure: "200 g", needsReview: false, basis: "source_scaled" }]);
  for (const query of ["How much cooked pasta?", "How much penne?", "How much pasta sauce?"]) {
    assert.deepEqual(planningQuantityAnswer(dinner, query).planningFacts, [], query);
    assert.equal(originalIngredientAnswer(source, query), undefined, query);
  }
  const embedded = recipe([{ name: "400 g any small pasta", measure: "" }], ["Add the pasta."]);
  const legacy = { ...dinner, recipe: embedded, planningIngredients: [{ name: "pasta", measure: "400 g" }] };
  assert.equal(originalIngredientAnswer(embedded, "How much pasta?").answer, "Original recipe ingredient: 400 g any small pasta.");
  const restored = planningIngredientStepAnswer(legacy, embedded, "How much pasta do I need, and when do I add it?");
  assert.deepEqual(restored?.planningFacts, saved.planningFacts);
  assert.equal(restored.sourceStep.text, embedded.instructions[0]);
  assert.deepEqual(legacy.planningIngredients, [{ name: "pasta", measure: "400 g" }]);
});

test("multiple pasta lines need clarification for a generic question and distinguish explicitly named shapes", () => {
  const two = recipe([{ name: "pasta", measure: "40 g" }, { name: "macaroni", measure: "50 g" }], ["Add the pasta."]);
  const meal = { ...dinner, recipe: two, ingredientOverrides: {} };
  assert.equal(originalIngredientAnswer(two, "How much pasta?"), undefined);
  assert.equal(planningQuantityAnswer(meal, "How much pasta?").answerStatus, "needs_clarification");
  assert.equal(originalIngredientAnswer(two, "How much macaroni?").evidenceId, "I2");
  assert.deepEqual(planningQuantityAnswer(meal, "How much macaroni?").planningFacts.map(row => row.measure), ["25 g"]);
  assert.equal(planningIngredientStepAnswer(meal, two, "How much macaroni, and when do I add it?"), undefined);
  for (const name of ["pasta", "macaroni"]) {
    const twoStates = recipe([{ name: "cooked macaroni", measure: "40 g" }, { name: "macaroni", measure: "50 g" }], [`Add the ${name} to thicken the soup.`]);
    assert.equal(originalIngredientAnswer(twoStates, `Why add ${name}?`), undefined);
    assert.equal(planningIngredientStepAnswer({ ...meal, recipe: twoStates }, twoStates, "How much macaroni, and when do I add it?"), undefined);
  }
  const one = recipe([{ name: "macaroni", measure: "50 g" }], ["Add the pasta."]);
  const addition = planningIngredientStepAnswer({ ...meal, recipe: one }, one, "How much macaroni, and when do I add the pasta?");
  assert.equal(addition?.sourceStep.text, one.instructions[0]);
});

test("open pasta choices answer for the category and source examples with the original or saved measure", () => {
  for (const [name, measure, subjects, planned] of [
    ["1 lb (450 g) ziti or other pasta", "", ["pasta", "ziti", "ziti or other pasta"], "225 g"],
    ["pasta (ideally penne)", "500 grams", ["pasta", "penne", "pasta (ideally penne)"], "250 g"],
    ["uncooked pasta, such as macaroni, elbows, or wagon wheels", "1 cup", ["pasta", "macaroni", "elbows", "elbow macaroni", "wagon wheels",
      "uncooked pasta, such as macaroni, elbows, or wagon wheels"], "120 ml"],
  ]) {
    const value = recipe([{ name, measure }], ["Add the pasta to the sauce."]);
    const meal = { ...dinner, recipe: value, planningIngredients: value.ingredients.map(ingredient => ({ ...ingredient })), ingredientOverrides: {} };
    for (const subject of subjects) {
      assert.deepEqual(originalIngredientAnswer(value, `How much ${subject} does the original recipe use?`), {
        answer: `Original recipe ingredient: ${[measure, name].filter(Boolean).join(" ")}.`, answerStatus: "answered", evidenceId: "I1",
      });
      const result = planningQuantityAnswer(meal, `How much ${subject} do I need?`);
      assert.equal(result.answerStatus, "answered", subject);
      assert.equal(result.planningFacts[0].measure, planned);
      assert.equal(result.planningFacts[0].sourceEvidenceId, "I1");
      const custom = planningIngredientStepAnswer({ ...meal, ingredientOverrides: { "0": "300 g" } }, value, `How much ${subject} do I need, and when do I add it?`);
      assert.equal(custom?.planningFacts[0].measure, "300 g");
      assert.equal(custom?.planningFacts[0].basis, "saved_override");
      assert.equal(custom?.sourceStep.evidenceId, "S1");
    }
    for (const subject of ["spaghetti", "cooked pasta", "pasta sauce", "spaghetti or other pasta"]) {
      assert.equal(originalIngredientAnswer(value, `How much ${subject}?`), undefined);
      assert.equal(planningQuantityAnswer(meal, `How much ${subject}?`).answerStatus, "needs_clarification");
    }
  }
});

test("open pasta choices keep missing source amounts and competing named references explicit", () => {
  const choice = { name: "Penne or your favourite pasta", measure: "" };
  const missing = recipe([choice]);
  for (const subject of ["pasta", "penne"]) {
    assert.equal(originalIngredientAnswer(missing, `How much ${subject}?`)?.answerStatus, "unsupported");
    assert.equal(planningQuantityAnswer({ ...dinner, recipe: missing }, `How much ${subject}?`).answerStatus, "needs_clarification");
  }
  const inDirection = recipe([choice], ["Add 200 g of penne."]);
  assert.equal(originalIngredientAnswer(inDirection, "How much pasta?"), undefined);
  const both = recipe([{ name: "ziti or other pasta", measure: "100 g" }, { name: "ziti", measure: "50 g" }], ["Add the ziti."]);
  assert.equal(originalIngredientAnswer(both, "How much ziti?"), undefined);
  assert.equal(planningQuantityAnswer({ ...dinner, recipe: both }, "How much ziti?").answerStatus, "needs_clarification");
  const different = recipe([{ name: "penne or other pasta", measure: "100 g" }], ["Add the pasta."]);
  const savedZiti = { ...dinner, recipe: different, planningIngredients: [{ name: "ziti or other pasta", measure: "100 g" }] };
  assert.equal(planningIngredientStepAnswer(savedZiti, different, "How much ziti, and when do I add it?"), undefined);
  const cooked = recipe([{ name: "cooked pasta, such as macaroni or wagon wheels", measure: "300 g" }]);
  assert.equal(originalIngredientAnswer(cooked, "How much cooked macaroni?")?.answerStatus, "answered");
  assert.equal(originalIngredientAnswer(cooked, "How much macaroni?"), undefined);
});

test("Chef distinguishes a required shape from an open source choice even when their reference names overlap", () => {
  const specific = { name: "ziti", measure: "100 g" }, open = { name: "ziti or other pasta", measure: "100 g" };
  const ziti = recipe([specific], ["Add the pasta."]);
  const exactChoice = "How much ziti or other pasta?";
  assert.equal(originalIngredientAnswer(ziti, exactChoice), undefined);
  assert.equal(planningQuantityAnswer({ ...dinner, recipe: ziti }, exactChoice).answerStatus, "needs_clarification");
  for (const [saved, original] of [[specific, open], [open, specific]]) {
    const value = recipe([original], ["Add the ziti."]);
    const meal = { ...dinner, recipe: value, planningIngredients: [saved] };
    assert.equal(planningIngredientStepAnswer(meal, value, "How much ziti do I need, and when do I add it?"), undefined);
  }
  const repeated = recipe([{ name: "pasta, such as elbows or elbow macaroni", measure: "100 g" }]);
  assert.equal(originalIngredientAnswer(repeated, "How much pasta, such as elbow macaroni?")?.answerStatus, "answered");
  assert.equal(originalIngredientAnswer(repeated, "How much pasta, such as elbows or penne?"), undefined);
});

test("source quantities do not match ingredient words inside different foods", () => {
  for (const [requested, name] of [["sugar", "sugar snap peas"], ["milk", "milk chocolate"], ["flour", "flour tortillas"], ["butter", "peanut butter"], ["rice", "rice vinegar"], ["milk", "coconut milk"]]) {
    const value = recipe([{ name, measure: "200 g" }]);
    const answer = originalIngredientAnswer(value, `How much ${requested} does the original recipe use?`);
    if (["sugar snap peas", "milk chocolate", "flour tortillas"].includes(name)) {
      assert.equal(answer?.answerStatus, "unsupported", name);
      assert.equal(answer.evidenceId, "I1");
      assert.equal(answer.answer, `The source ingredient list specifies 200 g ${name}. It does not give a separate amount of ${requested}.`);
    } else assert.equal(answer, undefined, name);
    assert.match(originalIngredientAnswer(value, `How much ${name} does the original recipe use?`).answer, /200 g/);
  }
});

test("different-food explanations defer when another ingredient or direction may provide the requested amount", () => {
  const tortillas = recipe([{ name: "flour tortillas", measure: "8" }]);
  assert.match(originalIngredientAnswer({ ...tortillas, ingredients: [...tortillas.ingredients, { name: "flour", measure: "1 cup" }] }, "How much flour does the original recipe use?").answer, /1 cup flour/);
  assert.equal(originalIngredientAnswer({ ...tortillas, ingredients: [...tortillas.ingredients, { name: "flour, sifted", measure: "1 cup" }] }, "How much flour does the original recipe use?"), undefined);
  for (const details of [{ instructions: ["Use 1 cup flour to dust the surface."] }, { sourceNotes: ["Add a handful of flour if needed."] }]) {
    assert.equal(originalIngredientAnswer({ ...tortillas, ...details }, "How much flour does the original recipe use?"), undefined);
  }
});

test("source quantity matching retains reviewed varieties, exact fractions and ambiguity", () => {
  const sugar = recipe([{ name: "granulated sugar", measure: "1 ½ tsp" }]);
  assert.deepEqual(originalIngredientAnswer(sugar, "How much sugar does the original recipe use?"), {
    answer: "Original recipe ingredient: 1 ½ tsp granulated sugar.", answerStatus: "answered", evidenceId: "I1",
  });
  const twoSugars = recipe([{ name: "brown sugar", measure: "1 tsp" }, { name: "white sugar", measure: "2 tsp" }]);
  assert.equal(originalIngredientAnswer(twoSugars, "How much sugar does the recipe use?"), undefined);
  assert.match(originalIngredientAnswer(twoSugars, "How much brown sugar does the recipe use?").answer, /1 tsp brown sugar/);
});

test("a missing source measure is stated explicitly without inventing an amount", () => {
  for (const query of ["How much salt should I use?", "How much salt do I need?", "How much salt?", "How much salt does the original recipe use?"]) {
    assert.deepEqual(originalIngredientAnswer(source, query), {
      answer: "The source ingredient list does not specify an amount for Salt.", answerStatus: "unsupported", evidenceId: "I3",
    }, query);
  }
  const qualitative = recipe([{ name: "salt", measure: "to taste" }]);
  assert.match(originalIngredientAnswer(qualitative, "How much salt should I use?").answer, /to taste salt/);
});

test("a blank ingredient measure cannot conceal an amount in source directions or notes", () => {
  for (const direction of ["Add 1 tsp salt.", "Add half a teaspoon of salt.", "Add a pinch of salt.", "Add salt to taste.", "Add ½ tsp salt."]) {
    assert.equal(originalIngredientAnswer({ ...source, instructions: [direction] }, "How much salt should I use?"), undefined, direction);
    assert.equal(originalIngredientAnswer({ ...source, sourceNotes: [direction] }, "How much salt should I use?"), undefined, direction);
  }
});

test("a nearby reason for another action cannot answer an ingredient-purpose question", () => {
  for (const text of [
    "Add sugar. Cover the pan to prevent splattering.",
    "Add sugar; cover the pan to prevent splattering.",
    "Add sugar and cover the pan to prevent splattering.",
    "Add sugar because it is listed. Cover the pan to prevent splattering.",
  ]) {
    const result = originalIngredientAnswer(recipe([{ name: "sugar", measure: "1 tsp" }], [text]), "What is the sugar used for?");
    assert.equal(result, undefined, text);
  }
});

test("direct source purpose and negated taste contrast remain exact quotes", () => {
  for (const text of [
    "Add sugar to balance the acidity.",
    "Sugar is added to balance the acidity.",
    "You do not want the sauce to be sweet, just not sour. Add sugar a little at a time.",
    "Taste and season accordingly. You do not want the sauce to be salty, just not unsalty. You do not want the sauce to be sweet, just not sour. Season by adding the remaining salt and sugar a little at a time, stirring completely between tastes.",
  ]) {
    for (const query of ["What is the sugar used for?", "Why add sugar?", "Why does the source tell me to add sugar?", "Why is sugar added?"]) {
      const answer = originalIngredientAnswer(recipe([{ name: "granulated sugar", measure: "1 ½ tsp" }], [text]), query);
      assert.equal(answer?.answer, `Source step 1: ${text}`, `${query}: ${text}`);
      assert.equal(answer.answerStatus, "answered");
    }
  }
});

test("purpose answers cannot borrow another step or omit a compound question", () => {
  const value = recipe([{ name: "sugar", measure: "1 tsp" }], ["Add sugar.", "Add sugar to balance acidity."]);
  assert.equal(originalIngredientAnswer(value, "Why add sugar?", { evidenceId: "S1", number: 1, text: value.instructions[0] }), undefined);
  for (const query of [
    "Why rinse rice, why add sugar?", "Why rinse rice why add sugar?", "Why rinse rice; why add sugar?",
    "Why add sugar, and how long do I cook it?", "How much sugar does the recipe use, why?",
    "How much sugar does the recipe use? Why add it?", "Why rinse rice then add sugar?",
  ]) assert.equal(originalIngredientAnswer(value, query), undefined, query);
});

test("saved quantity plus addition step preserves the override and exact source directions", () => {
  const before = structuredClone({ source, dinner });
  for (const query of [
    "How much milk do I need, and when should I add it?",
    "How much milk do I need and when do I add the milk?",
    "How much milk do I need? When should I add it?",
  ]) {
    const answer = planningIngredientStepAnswer(dinner, source, query);
    assert.equal(answer?.answerStatus, "answered", query);
    assert.equal(answer.answer, `For your dinner (2 servings): milk: 80 ml. Source step 2: ${source.instructions[1]}`);
    assert.deepEqual(answer.sourceStep, { evidenceId: "S2", number: 2, text: source.instructions[1] });
    assert.deepEqual(answer.planningFacts, [{ recipeId: source.id, ingredientIndex: 1, sourceEvidenceId: "I2", name: "milk", measure: "80 ml", needsReview: false, basis: "saved_override" }]);
  }
  assert.deepEqual({ source, dinner }, before);
  assert.match(originalIngredientAnswer(source, "How much milk does the original recipe use?").answer, /200 ml/);
});

test("saved mixed answers scale original amounts when there is no override", () => {
  const answer = planningIngredientStepAnswer({ ...dinner, ingredientOverrides: {} }, source, "How much milk do I need, and when should I add it?");
  assert.equal(answer.planningFacts[0].measure, "100 ml");
  assert.equal(answer.planningFacts[0].basis, "source_scaled");
});

test("mixed answers defer unknown saved amounts, changed identities and source scope", () => {
  const query = "How much milk do I need, and when should I add it?";
  for (const meal of [
    { ...dinner, ingredientOverrides: { "1": "a splash" } },
    { ...dinner, recipeId: "other" },
    { ...dinner, planningIngredients: [{ name: "milk", measure: "200 ml" }, { name: "pasta", measure: "400 g" }] },
    { ...dinner, planningIngredients: [{ name: "pasta", measure: "400 g" }, { name: "oat milk", measure: "200 ml" }] },
  ]) assert.equal(planningIngredientStepAnswer(meal, source, query), undefined);
  assert.equal(planningIngredientStepAnswer(dinner, source, "How much milk does the original recipe use, and when should I add it?"), undefined);
});

test("an addition answer needs one explicit addition of this ingredient", () => {
  for (const instructions of [
    ["Warm the milk."], ["Add milk chocolate to the bowl."], ["Add the eggs to the milk."],
    ["Do not add milk."], ["If needed, add milk."], ["Add milk.", "Add the remaining milk."],
  ]) assert.equal(planningIngredientStepAnswer(dinner, { ...source, instructions }, "How much milk do I need, and when should I add it?"), undefined, instructions.join(" "));
});

test("mixed shortcut declines unrelated, multi-ingredient and additional requests", () => {
  for (const query of [
    "How much milk do I need, and when should I add the pasta?",
    "How much pasta and milk do I need, and when should I add it?",
    "How much milk do I need, and when should I add it and why?",
    "How much milk do I need, and when should I add it? Why?",
    "How much milk do I need, and should I boil it?",
    "How much milk do I need, and when should I add it to stop curdling?",
  ]) assert.equal(planningIngredientStepAnswer(dinner, source, query), undefined, query);
});
