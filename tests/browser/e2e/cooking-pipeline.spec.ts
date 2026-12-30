import { test, expect, type APIRequestContext } from "@playwright/test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { KitchenState, PlannedMeal } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import type { ChefApiResponse, ChefRequest } from "../../../app/lib/chef-schema";
import { readAfterSave } from "./pending-kitchen-outbox";
import { writeFile } from "node:fs/promises";
const TODAY = "2026-10-22";
const importedIds: string[] = [];
let catalogCountBefore = 0;
const empty = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true });
async function read(request: APIRequestContext) { return (await request.get("/api/kitchen")).json(); }
async function save(request: APIRequestContext, state: KitchenState) {
  const current = await read(request);
  expect((await request.put("/api/kitchen", { data: { revision: current.revision, state } })).ok()).toBeTruthy();
}
function meal(recipe: Recipe, cooked = false): PlannedMeal {
  return { id: "review-dinner", date: TODAY, recipeId: recipe.id, recipe, title: recipe.title, baseServings: recipe.servings ?? null, servings: recipe.servings ?? null, batches: 1, locked: false, status: cooked ? "cooked" : "planned", ingredientOverrides: {}, ...(cooked ? { completion: { id: "already-completed", at: "2026-10-22T08:00:00.000Z", deductions: [] } } : {}) };
}
async function importRecipe(request: APIRequestContext, title: string, instructions: string[], ingredients = [{ name: "rice", measure: "200 g" }]): Promise<Recipe> {
  const source = { sourceUrl: "https://en.wikibooks.org/wiki/Cookbook:" + title.replaceAll(" ", "_"), title, ingredients, instructions, servings: 2 };
  const reviewHash = createHash("sha256").update(JSON.stringify(source)).digest("hex");
  const response = await request.post("/api/admin/recipes/import", { headers: { "Idempotency-Key": crypto.randomUUID() }, data: { recipes: [{ ...source, reviewed: true, reviewHash }] } });
  expect(response.status()).toBe(202);
  const accepted = await response.json();
  expect(accepted.statusUrl).toBe(`/api/admin/catalog/jobs/${accepted.job.id}`);
  let job = accepted.job;
  await expect.poll(async () => {
    const status = await request.get(accepted.statusUrl);
    expect(status.ok()).toBeTruthy();
    job = (await status.json()).job;
    return job.status;
  }, { timeout: 30_000 }).toBe("succeeded");
  const result = job.result.results[0];
  if (result.catalogId) importedIds.push(result.catalogId);
  expect(result.status).not.toBe("failed");
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  return catalog.recipes.find((item: Recipe) => item.id === result.catalogId);
}
test.beforeEach(async ({ page, request }, info) => {
  importedIds.length = 0;
  catalogCountBefore = (await (await request.get("/api/recipes/catalog")).json()).recipes.length;
  const now = new Date(TODAY + "T12:00:00+03:00");
  // Keep native performance.now() and animation frames for the sauce probe.
  if (info.tags.includes("@sauce-timing")) await page.clock.setFixedTime(now);
  else await page.clock.install({ time: now });
  await save(request, empty());
});
test.afterEach(async ({ request }, info) => {
  if (info.tags.includes("@sauce-timing")) {
    await request.post(process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control", { data: { mode: "valid", resetCalls: true } });
  }
  if (!importedIds.length) return;
  // Remove only this test's imports from the harness's disposable database.
  const state = process.env.RAG_CHEF_TEST_STATE_DIR;
  if (!state || realpathSync(state) !== realpathSync(resolve(process.cwd(), "..", "d1-state"))) throw new Error("Cooking regressions require the isolated test harness.");
  if (!importedIds.every(id => /^wikibooks:[a-f0-9]{64}$/.test(id))) throw new Error("Unexpected synthetic recipe identity.");
  const sql = `DELETE FROM recipes WHERE id IN (${importedIds.map(id => `'${id}'`).join(",")});`;
  execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--persist-to", state, "--command", sql], { timeout: 20000, stdio: "pipe" });
  expect((await (await request.get("/api/recipes/catalog")).json()).recipes.length).toBe(catalogCountBefore);
});
test("cooking again from a cooked dinner uses an unattached session and preserves kitchen history", async ({ page, request }) => {
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const source = catalog.recipes.find((item: Recipe) => item.id === "fixture-tomato-rice")!;
  const cooked = { ...meal(source, true), servings: 4, ingredientOverrides: { "0": "350 g" } };
  const pantry = [{ id: "rice-stock", name: "rice", measure: "500 g" }];
  await save(request, { ...empty(), pantry, meals: { [TODAY]: cooked } });
  await page.goto("/");
  await expect(page.getByText("No pantry amounts were deducted.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Recipe details", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: source.title, exact: true });
  await expect(drawer).toContainText("Starting again uses original recipe quantities");
  await drawer.getByRole("button", { name: "Start cooking again", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title, exact: true });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  const ingredients = cooking.getByRole("region", { name: "Ingredients for this dinner", exact: true });
  await expect(ingredients).toContainText("200 g"); await expect(ingredients).not.toContainText("350 g");
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  const completion = cooking.getByRole("region", { name: "Complete cooking", exact: true });
  await expect(completion).toContainText("not attached to a saved dinner");
  await cooking.screenshot({ path: process.env.RAG_CHEF_TEST_ARTIFACTS + "/cooked-again-completion-" + test.info().project.name + ".png", scale: "css" });
  await completion.getByRole("button", { name: "Finish session", exact: true }).click();
  await expect(cooking).toHaveCount(0);
  expect((await read(request)).state.meals[TODAY]).toEqual(cooked);
  expect((await read(request)).state.pantry).toEqual(pantry);
  expect(await page.evaluate(() => localStorage.getItem("rag-chef-cooking-v1"))).toBeNull();
});
test("a cooked dinner keeps its recorded pantry amounts after later pantry edits", async ({ page, request }) => {
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const source = catalog.recipes.find((item: Recipe) => item.id === "fixture-tomato-rice")!;
  const pantry = [{ id: "rice-stock", name: "rice", measure: "350 g", location: "cupboard" as const, useBy: TODAY }];
  await save(request, { ...empty(), pantry, meals: { [TODAY]: meal(source) } });
  await page.goto("/");
  const dinner = page.getByRole("region", { name: "Chosen dinner" });
  await dinner.getByRole("button", { name: "Cook dinner" }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox").check();
  await cooking.getByRole("button", { name: /Mark dinner cooked/ }).press("Enter");
  await expect(dinner.getByRole("heading", { name: source.title })).toBeFocused();
  await dinner.locator("summary").filter({ hasText: "Pantry changes" }).press("Enter");
  const receipt = dinner.getByRole("list", { name: "Recorded pantry changes" });
  await expect(receipt).toContainText("Used 200 g. 150 g left after cooking.");
  await expect(receipt).toContainText("Cupboard");
  await expect(receipt).toContainText("Oct 22, 2026");
  await expect.poll(async () => (await read(request)).state.pantry[0].measure).toBe("150 g");
  const { state } = await read(request);
  await save(request, { ...state, pantry: [{ ...pantry[0], measure: "450 g" }] });
  await page.reload();
  await dinner.locator("summary").filter({ hasText: "Pantry changes" }).press("Enter");
  await expect(receipt).toContainText("Used 200 g. 150 g left after cooking.");
  await dinner.getByRole("button", { name: "Undo cooked" }).click();
  await expect(receipt).toHaveCount(0);
  await expect.poll(async () => (await read(request)).state.pantry[0].measure).toBe("650 g");
});

test("the cooked card repeats a selected method with original quantities and confirms session replacement", async ({ page, request }) => {
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const source = catalog.recipes.find((item: Recipe) => item.id === "fixture-tomato-rice")!;
  const recipe = { ...source, instructions: ["Stovetop", "Boil the rice.", "Oven", "Bake the rice."] };
  const cooked = { ...meal(recipe, true), servings: 4, ingredientOverrides: { "0": "350 g" } };
  await save(request, { ...empty(), meals: { [TODAY]: cooked } });
  const before = await read(request);
  await page.goto("/");
  const dinner = page.getByRole("region", { name: "Chosen dinner" });
  const repeat = dinner.getByRole("button", { name: "Start cooking again" });
  await expect(dinner).toContainText("Uses original recipe quantities.");
  await repeat.press("Enter");
  const picker = dinner.getByRole("region", { name: "Choose cooking method" });
  await picker.getByRole("button", { name: "Cook with Stovetop" }).press("Enter");
  const cooking = page.getByRole("dialog", { name: "Cooking " + recipe.title });
  await expect(cooking).toContainText("Boil the rice.");
  await cooking.getByRole("button", { name: /Exit cooking/ }).click();
  await repeat.press("Enter");
  await picker.getByRole("button", { name: "Cook with Oven" }).press("Enter");
  const replace = page.getByRole("dialog", { name: "Replace cooking session" });
  await replace.getByRole("button", { name: "Replace cooking session" }).press("Enter");
  await expect(cooking).toContainText("Bake the rice.");
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  const ingredients = cooking.getByRole("region", { name: "Ingredients for this dinner" });
  await expect(ingredients).toContainText("Original recipe quantities");
  await expect(ingredients).toContainText("200 g");
  const finish = cooking.getByRole("button", { name: "Finish cooking" });
  await finish.press("Enter");
  const review = cooking.getByRole("region", { name: "Complete cooking" });
  await expect(review.getByRole("heading", { name: "Finished cooking?" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(review.getByRole("button", { name: "Back to directions" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(finish).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(review.getByRole("button", { name: "Finish session" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cooking).toHaveCount(0);
  await expect(dinner.getByRole("heading", { name: recipe.title })).toBeFocused();
  expect(await read(request)).toEqual(before);
  await repeat.press("Enter");
  await dinner.getByRole("button", { name: "Undo cooked" }).click();
  await expect(picker).toHaveCount(0);
  await expect(dinner.getByRole("button", { name: "Cook dinner", exact: true })).toBeVisible();
});

test("procedural source directions stay in the full method until cooking is finished", async ({ page, request }) => {
  const source = await importRecipe(request, "Cooking Review Directions", ["Boil water.", "Cook rice according to package instructions", "Drain and serve."]);
  expect(source.instructions[1]).toBe("Cook rice according to package instructions");
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  await page.goto("/"); await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  await expect(page.getByRole("region", { name: "Choose cooking method", exact: true })).toHaveCount(0);
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title, exact: true });
  await expect(cooking).toContainText("Boil water.");
  await expect(cooking.getByRole("button", { name: "Finish cooking", exact: true })).toHaveCount(0);
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await expect(cooking).toContainText("Cook rice according to package instructions");
  await cooking.screenshot({ path: process.env.RAG_CHEF_TEST_ARTIFACTS + "/complete-directions-" + test.info().project.name + ".png", scale: "css" });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await expect(cooking).toContainText("Drain and serve.");
  await expect(cooking.getByRole("button", { name: "Finish cooking", exact: true })).toBeVisible();
});

test("previously saved sessions attached to cooked dinners can finish without replaying completion", async ({ page, request }) => {
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const source = catalog.recipes.find((item: Recipe) => item.id === "fixture-tomato-rice")!;
  const cooked = { ...meal(source, true), ingredientOverrides: { "0": "350 g" } };
  const pantry = [{ id: "rice-stock", name: "rice", measure: "500 g" }];
  await save(request, { ...empty(), pantry, meals: { [TODAY]: cooked } });
  await page.addInitScript(({ recipe, dinner }) => {
    localStorage.setItem("rag-chef-cooking-v1", JSON.stringify({ version: 1, id: "legacy-cooked-session", recipe, plannedMeal: dinner,
      instructions: recipe.instructions, method: "Main method", step: recipe.instructions.length - 1,
      timer: { durationMs: 300000, remainingMs: 120000, endAt: null, status: "paused" }, soundEnabled: false }));
  }, { recipe: source, dinner: cooked });
  await page.goto("/");
  await page.getByRole("button", { name: "Resume cooking", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title, exact: true });
  await expect(cooking.getByRole("timer", { name: "Time remaining", exact: true })).toHaveText("02:00");
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  const completion = cooking.getByRole("region", { name: "Complete cooking", exact: true });
  await expect(completion).toContainText("already marked cooked");
  await completion.getByRole("button", { name: "Finish session", exact: true }).click();
  await expect(cooking).toHaveCount(0);
  expect((await read(request)).state.meals[TODAY]).toEqual(cooked);
  expect((await read(request)).state.pantry).toEqual(pantry);
  expect(await page.evaluate(() => localStorage.getItem("rag-chef-cooking-v1"))).toBeNull();
});
test("a checked step answer stays usable while an optional Chef tip is reviewed", async ({ page, request }) => {
  const source = await importRecipe(request, "Stirred Tomato Sauce", ["Stir for 45 seconds.", "Serve the sauce."],
    [{ name: "tomatoes", measure: "400 g" }]);
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  const before = await read(request);
  await page.goto("/");
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title });
  await cooking.getByRole("button", { name: "Set timer", exact: true }).click();
  await page.clock.pauseAt(new Date(TODAY + "T12:10:00+03:00"));
  await cooking.getByRole("button", { name: "Start 5 min timer", exact: true }).click();
  await cooking.getByText("Ask about this step", { exact: true }).click();
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const reply = help.locator(".step-chef-reply");
  const recipe = reply.locator(".step-explanation");
  const tip = reply.getByRole("region", { name: "Chef tip" });
  const waiting = reply.getByText("Checking an optional Chef tip…");
  const timer = cooking.getByRole("timer", { name: "Time remaining" });
  const control = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
  const path = resolve(process.env.RAG_CHEF_TEST_ARTIFACTS!, "tip-" + test.info().project.name);
  const log: object[] = [];
  async function model(mode: string) {
    expect((await request.post(control, { data: { mode, release: true, resetCalls: true } })).ok()).toBeTruthy();
  }
  async function ask(question: string) {
    await help.getByRole("textbox").fill(question);
    await help.getByRole("button", { name: "Ask Chef about step" }).click();
  }
  async function holdReview() {
    await model("tip_hold");
    const start = performance.now();
    await ask("What should it look like?");
    await expect(waiting).toBeVisible();
    await expect(recipe).toHaveText("Stir for 45 seconds. This step does not specify a more detailed doneness cue.");
    const visibleMs = Math.round(performance.now() - start);
    await expect.poll(async () => (await (await request.get(control)).json()).pending).toBe(1);
    await expect(tip).toHaveCount(0);
    await expect(reply).not.toContainText("Sweep the spoon");
    return visibleMs;
  }
  try {
    const visibleMs = await holdReview();
    const held = performance.now();
    await reply.getByText("Source for this answer").click();
    await expect(reply.locator("blockquote")).toHaveText(source.instructions[0]);
    await reply.screenshot({ path: path + "-pending.png", scale: "css" });
    await page.clock.fastForward("00:00:05");
    await expect(timer).toHaveText("04:55");
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 5000 - (performance.now() - held))));
    await expect(waiting).toBeVisible();
    const heldMs = Math.round(performance.now() - held);
    await model("tip_approve");
    await expect(tip).toContainText("Sweep the spoon around the edge of the pan.");
    await expect(recipe).toContainText("Stir for 45 seconds.");
    await expect(waiting).toHaveCount(0);
    await reply.screenshot({ path: path + "-reviewed.png", scale: "css" });
    log.push({ visibleMs, heldMs, approved: await reply.innerText() });

    await holdReview();
    await model("tip_reject");
    await expect(waiting).toHaveCount(0);
    await expect(tip).toHaveCount(0);
    await expect(recipe).toContainText("does not specify");
    await reply.screenshot({ path: path + "-rejected.png", scale: "css" });
    log.push({ rejected: await reply.innerText() });

    await holdReview();
    await ask("How long does this step take?");
    await expect(recipe).toHaveText("Stir for 45 seconds.");
    await model("tip_approve");
    await page.clock.fastForward("00:00:05");
    await expect(timer).toHaveText("04:50");
    await expect(tip).toHaveCount(0);
    log.push({ replacement: await reply.innerText(), timer: await timer.innerText() });

    await holdReview();
    await cooking.getByRole("button", { name: /Next step/ }).click();
    await model("tip_approve");
    await page.clock.fastForward("00:00:05");
    await expect(timer).toHaveText("04:45");
    await expect(reply).toHaveCount(0);
    await cooking.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(reply).toHaveCount(0);
    expect(await read(request)).toEqual(before);
    log.push({ changedStep: true, staleTip: false, timer: await timer.innerText(), kitchenUnchanged: true });
    await writeFile(path + ".json", JSON.stringify(log, null, 2));
  } finally {
    await model("valid");
  }
});

test("numbered source directions keep their canonical step evidence IDs in cooking help", async ({ page, request }) => {
  const source = await importRecipe(request, "Cooking Review Numbered Rice", ["1. Rinse the rice.", "2. Simmer the rice for 10 minutes."]);
  expect(source.instructions[0]).toBe("1. Rinse the rice.");
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  await page.goto("/"); await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title, exact: true });
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const question = help.getByRole("textbox", { name: "Question about this step" });
  const reply = help.locator(".step-chef-reply");
  const explanation = reply.locator(".step-explanation");
  const sourceToggle = reply.getByText("Source for this answer", { exact: true });
  const evidence = reply.locator("blockquote");
  const modelControl = `${process.env.RAG_CHEF_TEST_MODEL_URL}/__test/control`;
  try {
    expect((await request.post(modelControl, { data: { mode: "focused_step" } })).ok()).toBeTruthy();
    await expect(cooking.getByText("Rinse the rice.", { exact: true })).toBeVisible();
    await cooking.getByText("Ask about this step", { exact: true }).click();
    await expect(help).not.toContainText("this saved step cannot be matched");

    async function ask(text: string, stepEvidenceId: string) {
      await question.fill(text);
      const responding = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
      await help.getByRole("button", { name: "Ask Chef about step" }).click();
      const response = await responding;
      expect(response.ok()).toBeTruthy();
      expect(response.request().postDataJSON().context).toMatchObject({ recipeId: source.id, stepEvidenceId });
    }

    await ask("What does this instruction mean?", "S1");
    await expect(explanation).toBeVisible();
    await expect(explanation).toHaveText("Rinse the rice.");
    await sourceToggle.click();
    await expect(evidence).toHaveText([source.instructions[0]]);

    await cooking.getByRole("button", { name: /Next step/ }).click();
    await expect(cooking.getByText("Simmer the rice for 10 minutes.", { exact: true })).toBeVisible();
    await expect(reply).toHaveCount(0);
    await ask("How long does this step take?", "S2");
    await expect(explanation).toBeVisible();
    await expect(explanation).toHaveText(/^Simmer (?:the rice )?for 10 minutes\.$/);
    await sourceToggle.click();
    await expect(evidence).toBeVisible();
    await expect(evidence).toHaveText([source.instructions[1]]);
    await expect(reply).not.toContainText("Rinse the rice.");
    await expect.poll(async () => (await (await request.get("/api/recipes/catalog")).json()).recipes.find((item: Recipe) => item.id === source.id).instructions).toEqual(source.instructions);
    await cooking.screenshot({ path: process.env.RAG_CHEF_TEST_ARTIFACTS + "/numbered-step-help-" + test.info().project.name + ".png", scale: "css" });
  } finally {
    expect((await request.post(modelControl, { data: { mode: "valid", resetCalls: true } })).ok()).toBeTruthy();
  }
});

test("cooking answers follow the selected method and a late reply stays on its original step", async ({ page, request }) => {
  const source = await importRecipe(request, "Cooking Review Method Rice", [
    "Stovetop", "Warm the broth.", "Simmer the rice.", "Oven", "Rinse the rice.", "Warm the sauce gently. Do not let it boil.",
  ]);
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  const kitchenBefore = await read(request);
  await page.goto("/");
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  await page.getByRole("button", { name: "Cook with Oven", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title });
  await expect(cooking).toContainText("Rinse the rice.");
  await cooking.getByRole("button", { name: "Set timer", exact: true }).click();
  await page.clock.pauseAt(new Date(TODAY + "T12:10:00+03:00"));
  await cooking.getByRole("button", { name: "Start 5 min timer", exact: true }).click();
  await cooking.getByText("Ask about this step", { exact: true }).click();
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const question = help.getByRole("textbox");
  const submit = help.getByRole("button", { name: "Ask Chef about step" });
  const reply = help.locator(".step-chef-reply");
  await question.fill("What does step 2 mean?");
  const posted = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
  await submit.click();
  const result = await (await posted).json();
  expect(result.resolvedContext).toMatchObject({ stepEvidenceId: "S5", methodStep: { number: 2, evidenceId: "S6" } });
  expect(result.sourceFacts).toContainEqual({ recipeId: source.id, evidenceId: "S6", fact: source.instructions[5] });
  await expect(reply.locator(".step-explanation")).toContainText("Do not let it boil");
  await expect(reply.getByRole("region", { name: "Boiling explained" })).toContainText("large bubbles");
  await expect(reply.locator(".step-explanation + .technique-reference")).toBeVisible();
  await reply.getByText("Source for this answer").click();
  await expect(reply.locator("blockquote")).toHaveText(source.instructions[5]);

  await question.fill("Explain step 3");
  await submit.click();
  await expect(reply).toContainText("couldn’t match step 3");
  await expect(reply.locator("blockquote")).toHaveCount(0);

  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let ready!: () => void;
  const waiting = new Promise<void>(resolve => { ready = resolve; });
  await page.route("**/api/chef", async route => {
    const response = await route.fetch();
    ready();
    await gate;
    await route.fulfill({ response });
  });
  try {
    await question.fill("What does step 2 mean?");
    await submit.click();
    await waiting;
    await cooking.getByRole("button", { name: /Next step/ }).click();
    // The new step is usable even before the intercepted old reply is released.
    await expect(submit).toHaveText("Ask Chef about step");
    release();
    await page.unrouteAll({ behavior: "wait" });
    await expect(reply).toHaveCount(0);
    await cooking.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(reply).toHaveCount(0);
  } finally { release(); }
  await page.clock.fastForward("00:00:30");
  await expect(cooking.getByRole("timer", { name: "Time remaining" })).toHaveText("04:30");
  expect(await read(request)).toEqual(kitchenBefore);
});

test("reserved ingredient follow-ups cross a step, clarify two liquids and reset on recipe change", async ({ page, request }) => {
  const water = { name: "pasta water", measure: "1 cup" };
  const pasta = await importRecipe(request, "Pasta with Sauce", [
    "Reserve 1 cup of pasta water.", "Stir ¼ cup of it into the sauce.",
  ], [water, { name: "sauce", measure: "100 ml" }]);
  const broth = await importRecipe(request, "Pasta with Broth", [
    "Reserve 1 cup of pasta water and ½ cup of broth.", "Add ¼ cup of the reserved pasta water and 2 tablespoons of the reserved broth to the sauce.",
  ], [water, { name: "broth", measure: "½ cup" }, { name: "sauce", measure: "100 ml" }]);
  const rice = await importRecipe(request, "Rice with Peas", ["Warm the rice and peas."], [
    { name: "rice", measure: "200 g" }, { name: "peas", measure: "80 g" },
  ]);
  await save(request, { ...empty(), meals: {
    [TODAY]: meal(pasta),
    "2026-10-23": { ...meal(broth), date: "2026-10-23", id: "broth-dinner" },
    "2026-10-24": { ...meal(rice), date: "2026-10-24", id: "rice-dinner" },
  } });
  const before = await read(request);
  await page.goto("/");
  const cooking = page.getByRole("dialog", { name: /^Cooking / });
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const reply = help.locator(".step-chef-reply");
  const session = () => page.evaluate(() => JSON.parse(localStorage.getItem("rag-chef-cooking-v1")!));
  async function start(recipe: Recipe) {
    if (recipe !== pasta) await cooking.getByRole("button", { name: /Exit cooking/ }).click();
    await page.locator(".side-nav, .mobile-nav").getByRole("button", { name: /Plan/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: new RegExp("^Cook " + recipe.title + " ") }).click();
    if (recipe !== pasta) await page.getByRole("dialog", { name: "Replace cooking session" }).getByRole("button", { name: "Replace cooking session" }).click();
    await expect(cooking).toHaveAccessibleName("Cooking " + recipe.title);
    await cooking.getByText("Ask about this step", { exact: true }).click();
    await expect(reply).toHaveCount(0);
  }
  async function ask(recipe: Recipe, step: number, query: string, name: string, clarify = false) {
    await expect(cooking.locator(".cook-step-number")).toHaveText("Step " + step);
    await expect.poll(session).toMatchObject({ recipe: { id: recipe.id }, step: step - 1 });
    const active = await session();
    await help.getByRole("textbox").fill(query);
    const pending = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
    await help.getByRole("button", { name: "Ask Chef about step" }).click();
    const response = await pending;
    expect(response.ok()).toBeTruthy();
    if (step === 1) expect(response.request().postDataJSON().history).toEqual([]);
    const result: ChefApiResponse = await response.json();
    const evidenceId = "S" + step;
    expect(result.resolvedContext).toMatchObject({ recipeId: recipe.id, purpose: "cooking", stepEvidenceId: evidenceId });
    expect(result.chefChanges).toEqual([]);
    const explanation = reply.locator(".step-explanation");
    await expect(explanation).toHaveText(result.answer);
    const answer = await explanation.innerText();
    expect(result.answerStatus, answer).toBe(clarify ? "needs_clarification" : "answered");
    expect(result.sourceFacts.every(fact => fact.recipeId === recipe.id)).toBe(true);
    if (!clarify) {
      const fact = recipe.instructions[step - 1];
      expect(result.sourceFacts).toContainEqual({ recipeId: recipe.id, evidenceId, fact });
      await reply.getByText("Source for this answer", { exact: true }).click();
      await expect(reply.locator(".step-source-evidence").getByText(fact, { exact: true })).toBeVisible();
    }
    expect(await session()).toEqual(active);
    expect(await read(request)).toEqual(before);
    if (process.env.RAG_CHEF_TEST_ARTIFACTS) {
      const path = resolve(process.env.RAG_CHEF_TEST_ARTIFACTS, `reserved-${test.info().project.name}-${name}`);
      await reply.screenshot({ path: path + ".png", scale: "css" });
      await writeFile(path + ".json", JSON.stringify({ recipe: recipe.title, step, query, answer, status: result.answerStatus,
        evidence: result.sourceFacts, kitchenUnchanged: true, cookingSessionUnchanged: true }, null, 2));
    }
    if (!clarify) await reply.getByText("Source for this answer", { exact: true }).click();
    return answer;
  }

  await start(pasta);
  expect(await ask(pasta, 1, "How much pasta water should I save?", "save")).toMatch(/\b1 cup\b/i);
  await cooking.getByRole("button", { name: /Next step/ }).click();
  const addition = await ask(pasta, 2, "How much of that goes in now?", "add");
  expect(addition).toMatch(/(?:¼|1\/4|0\.25) cup/i);
  expect(addition).toMatch(/\b1 cup\b/i);
  expect(addition).toMatch(/reserv|sav|set aside/i);
  expect(addition).toMatch(/pasta water/i);

  await start(broth);
  const both = await ask(broth, 1, "How much pasta water and broth should I save?", "save-both");
  expect(both).toMatch(/pasta water/i);
  expect(both).toMatch(/broth/i);
  await cooking.getByRole("button", { name: /Next step/ }).click();
  const question = await ask(broth, 2, "How much of that?", "clarify", true);
  expect(question).toMatch(/pasta water/i);
  expect(question).toMatch(/broth/i);
  expect(question).toContain("?");
  const resolved = await ask(broth, 2, "Broth", "broth");
  expect(resolved).toMatch(/2 (?:tablespoons|tbsp)/i);
  expect(resolved).toMatch(/broth/i);
  expect(resolved).not.toMatch(/(?:¼|1\/4|0\.25) cup/i);

  await start(rice);
  const fresh = await ask(rice, 1, "How much of that goes in now?", "new-recipe", true);
  expect(fresh).not.toMatch(/pasta water|broth|cup|tablespoon|tbsp/i);
  expect(fresh).toContain("?");
});

test("Chef distinguishes the saved milk amount from the original numbered direction in the selected method", async ({ page, request }) => {
  const source = await importRecipe(request, "Cooking Review Oven Milk Rice", [
    "Stovetop", "Simmer the rice and milk together.", "Oven", "Rinse the rice.", "Pour in 100 ml milk.",
  ], [{ name: "rice", measure: "200 g" }, { name: "milk", measure: "100 ml" }]);
  const dinner = { ...meal(source), ingredientOverrides: { "1": "175 ml" } };
  await save(request, { ...empty(), meals: { [TODAY]: dinner } });
  const before = await read(request);
  await page.goto("/");
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  await page.getByRole("button", { name: "Cook with Oven", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title });
  await expect(cooking).toContainText("Rinse the rice.");
  await cooking.getByText("Ask about this step", { exact: true }).click();
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  await help.getByRole("textbox").fill("What do I do in step 2?");
  const posted = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
  await help.getByRole("button", { name: "Ask Chef about step" }).click();
  const result = await (await posted).json();
  expect(result.resolvedContext).toMatchObject({ stepEvidenceId: "S4", methodStep: { number: 2, evidenceId: "S5" } });
  const reply = help.locator(".step-chef-reply");
  const lead = reply.locator(".step-explanation");
  await expect(lead).toContainText(/saved dinner total:\s*175 ml milk/i);
  await expect(lead).toContainText(/original direction:\s*Pour in 100 ml milk\./i);
  await expect(reply).not.toContainText("Simmer the rice");
  const sourceDisclosure = reply.locator(".step-source-evidence");
  await expect(sourceDisclosure).not.toHaveAttribute("open");
  await sourceDisclosure.locator("summary").click();
  await expect(sourceDisclosure.getByText(source.instructions[4], { exact: true })).toBeVisible();
  await expect(sourceDisclosure).not.toContainText("175 ml");
  expect(await read(request)).toEqual(before);
});

for (const fixture of [
  { title: "Vanilla Milk Pudding", steps: ["Whisk 50 ml of milk with the cornstarch.", "Stir in 150 ml of milk and simmer until thick."], explicit: true },
  { title: "Cinnamon Milk Pudding", steps: ["Whisk some of the milk with the cornstarch.", "Stir in the remaining milk and simmer until thick."], explicit: false },
]) {
  test(`Chef keeps repeated additions separate from the saved dinner total for ${fixture.title}`, async ({ page, request }) => {
    const source = await importRecipe(request, fixture.title, fixture.steps, [{ name: "milk", measure: "200 ml" }, { name: "cornstarch", measure: "10 g" }]);
    await page.goto("/");
    await page.getByRole("textbox", { name: "Dinner request" }).fill(source.title);
    await page.getByRole("button", { name: "Find my dinner", exact: true }).click();
    await page.getByRole("button", { name: `Ask about ${source.title}`, exact: true }).click();
    await page.getByRole("textbox", { name: "Follow-up question" }).fill("How much milk does the original recipe use?");
    await page.getByRole("button", { name: "Ask recipe question" }).click();
    await expect(page.locator(".chef-answer")).toContainText("200 ml milk");
    const evidence = page.locator(".grounding-disclosure");
    if (await evidence.getAttribute("open") === null) await evidence.locator("summary").click();
    await evidence.getByRole("button", { name: `Open evidence for ${source.title}` }).click();
    await page.getByRole("dialog", { name: source.title }).getByRole("button", { name: "Choose for tonight", exact: true }).click();
    const chosen = page.getByRole("region", { name: "Chosen dinner" });
    await chosen.getByText("Adjust amounts", { exact: true }).click();
    await chosen.getByRole("textbox", { name: /milk amount/i }).fill("300 ml");
    const before = await readAfterSave(page, request);
    const dinner = before.state.meals[TODAY];
    expect(dinner.ingredientOverrides["0"]).toBe("300 ml");
    expect(dinner.servings).toBe(2);
    await chosen.getByRole("button", { name: /Cook (?:this )?dinner/i }).click();
    const cooking = page.getByRole("dialog", { name: `Cooking ${source.title}`, exact: true });
    await cooking.getByText("Ask about this step", { exact: true }).click();
    const help = cooking.getByRole("region", { name: "Cooking step help" });
    const reply = help.locator(".step-chef-reply");
    const history: NonNullable<ChefRequest["history"]> = [];
    async function ask(query: string) {
      await help.getByRole("textbox").fill(query);
      const pending = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
      await help.getByRole("button", { name: "Ask Chef about step" }).click();
      const response = await pending;
      expect(response.ok()).toBeTruthy();
      expect(response.request().postDataJSON().history).toEqual(history);
      const result: ChefApiResponse = await response.json();
      expect(result.resolvedContext).toMatchObject({ recipeId: source.id, mealId: dinner.id, mealDate: TODAY, purpose: "cooking", stepEvidenceId: "S1" });
      expect(result.generation).toBe("catalog_fallback");
      expect(result.timings).toMatchObject({ generationMs: 0, verificationMs: 0 });
      history.push({ role: "user", content: query }, { role: "assistant", content: result.answer });
      return result;
    }
    const control = `${process.env.RAG_CHEF_TEST_MODEL_URL}/__test/control`;
    await request.post(control, { data: { resetCalls: true } });
    const total = await ask("How much milk do I need for this dinner?");
    expect(total.planningFacts).toContainEqual(expect.objectContaining({ name: "milk", measure: "300 ml", basis: "saved_override" }));
    await expect(reply.getByRole("region", { name: "Your dinner amounts" })).toContainText("300 ml");

    for (const [step, question] of ["How much goes in now?", "What about the rest?"].entries()) {
      const result = await ask(question);
      const evidenceId = `S${step + 1}`;
      expect(result.answerStatus).toBe(fixture.explicit ? "answered" : "unsupported");
      expect(result.sourceFacts).toEqual(expect.arrayContaining([
        { recipeId: source.id, evidenceId: "I1", fact: "200 ml milk" },
        { recipeId: source.id, evidenceId, fact: fixture.steps[step] },
      ]));
      expect(result.selectedEvidenceByRecipeId?.[source.id]).toContain(evidenceId);
      expect(result.planningFacts).toContainEqual(expect.objectContaining({ name: "milk", measure: "300 ml", basis: "saved_override" }));
      expect(result.answer).toMatch(/300 ml/i);
      expect(result.answer).toMatch(/(?:saved|dinner).*total|total.*(?:saved|dinner)/i);
      expect(result.answer).toMatch(/(?:saved|dinner)[^.\n]*(?:does not|doesn.t|unknown|unstated|unspecified|no .*split)/i);
      const allowedAmounts = fixture.explicit ? [50, 150, 200, 300] : [200, 300];
      const amounts = Array.from(result.answer.matchAll(/\b(\d+(?:\.\d+)?)\s*ml\b/gi), match => Number(match[1]));
      expect(amounts.filter(value => !allowedAmounts.includes(value))).toEqual([]);
      if (fixture.explicit) expect(result.answer).toMatch(step === 0 ? /\b50 ml\b/i : /\b150 ml\b/i);
      else {
        expect(result.answer).toMatch(step === 0 ? /some|portion/i : /remaining|rest/i);
        expect(result.answer).toMatch(/(?:direction|recipe|source|step)[^.\n]*(?:no measured amount|does not (?:specify|state|give)|unspecified)/i);
      }
      await expect(reply.locator(".step-explanation")).toHaveText(result.answer);
      const disclosure = reply.locator(".step-source-evidence");
      if (await disclosure.getAttribute("open") === null) await disclosure.locator("summary").click();
      await expect(disclosure.getByText(fixture.steps[step], { exact: true })).toBeVisible();
      await expect(disclosure).not.toContainText("300 ml");
    }
    const { calls } = await (await request.get(control)).json();
    expect(calls.filter((call: { path: string }) => call.path === "/api/chat")).toEqual([]);
    expect(await read(request)).toEqual(before);
  });
}

test("step history keeps the clarification's source ID and only the checked answer after a Chef tip", async ({ page, request }) => {
  const source = await importRecipe(request, "Green Rice Probe", ["Warm the rice and peas.", "Stir for 45 seconds.", "Serve the rice."],
    [{ name: "rice", measure: "200 g" }, { name: "peas", measure: "80 g" }]);
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  await page.goto("/");
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title });
  await cooking.getByText("Ask about this step", { exact: true }).click();
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const explanation = help.locator(".step-chef-reply .step-explanation");
  const control = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
  const history: NonNullable<ChefRequest["history"]> = [];

  async function ask(query: string, stepEvidenceId: string, answer: string) {
    await help.getByRole("textbox").fill(query);
    const pending = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
    await help.getByRole("button", { name: "Ask Chef about step" }).click();
    const response = await pending;
    expect(response.ok()).toBeTruthy();
    const body: ChefRequest = response.request().postDataJSON();
    expect(body.context?.stepEvidenceId).toBe(stepEvidenceId);
    expect(body.history).toEqual(history);
    await expect(explanation).toHaveText(answer);
    history.push({ role: "user", content: query }, { role: "assistant", content: answer });
    return response.headers()["content-type"];
  }

  try {
    expect((await request.post(control, { data: { mode: "tip_approve" } })).ok()).toBeTruthy();
    await ask("How much of that goes in now?", "S1", "Which ingredient in step 1 do you mean?");
    history[1].stepEvidenceId = "S1";
    await cooking.getByRole("button", { name: /Next step/ }).click();
    const format = await ask("What should it look like?", "S2", "Stir for 45 seconds. This step does not specify a more detailed doneness cue.");
    // The tip-enabled server streams the checked answer before delivering the optional tip.
    if (format.startsWith("application/x-ndjson")) {
      await expect(help.getByRole("region", { name: "Chef tip" })).toContainText("Sweep the spoon around the edge of the pan.");
    }
    await ask("How long does this step take?", "S2", "Stir for 45 seconds.");
  } finally {
    await request.post(control, { data: { mode: "valid", resetCalls: true } });
  }
});

test("Chef adapts sauce advice as the cook adds water and reaches the spoon cue", async ({ page, request }) => {
  const step = "Stir in 1 tablespoon of reserved water at a time until the sauce coats the spoon.";
  const source = await importRecipe(request, "Tomato Pasta Sauce", [
    "Warm the tomato sauce.", step, "Serve over pasta.",
  ], [{ name: "tomato sauce", measure: "200 ml" }, { name: "reserved water", measure: "60 ml" }, { name: "pasta", measure: "200 g" }]);
  const dinner = meal(source);
  const pantry = [{ id: "milk-stock", name: "milk", measure: "300 ml" }];
  await save(request, { ...empty(), pantry, meals: { [TODAY]: dinner } });
  const before = await read(request);
  await page.goto("/");
  await page.getByRole("region", { name: "Chosen dinner" }).getByRole("button", { name: "Cook dinner" }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + source.title, exact: true });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await expect(cooking.getByText(step, { exact: true })).toBeVisible();
  const session = () => page.evaluate(() => JSON.parse(localStorage.getItem("rag-chef-cooking-v1") ?? "null"));
  const active = await session();
  expect(active).toMatchObject({ recipe: { id: source.id }, plannedMeal: { id: dinner.id }, step: 1 });
  await cooking.getByText("Ask about this step", { exact: true }).click();
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const reply = help.locator(".step-chef-reply");
  const turns = [
    { query: "My sauce is too thick. What should I do?", checks: [/stir/i, /(?:1|one) tablespoon of reserved water/i] },
    { query: "I stirred in one spoonful and it’s still too thick.", checks: [/spoonful/i, /another|next|one more|1 more/i, /(?:1|one) (?:more )?tablespoon of reserved water/i, /check/i] },
    { query: "It coats the spoon now. More?", checks: [/\b(?:stop|no more|don['’]t add|do not add)\b/i] },
  ];
  for (const [i, { query, checks }] of turns.entries()) {
    await help.getByRole("textbox").fill(query);
    const posted = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
    await help.getByRole("button", { name: "Ask Chef about step" }).click();
    const response = await posted;
    expect(response.ok()).toBeTruthy();
    const result: ChefApiResponse = await response.json();
    expect(result.resolvedContext).toMatchObject({ recipeId: source.id, mealId: dinner.id, mealDate: TODAY, purpose: "cooking", stepEvidenceId: "S2" });
    expect(result.answerStatus).toBe("answered");
    expect(result.chefChanges).toEqual([]);
    expect(result.sourceFacts).toEqual([expect.objectContaining({ recipeId: source.id, evidenceId: "S2", fact: step })]);
    const explanation = reply.locator(".step-explanation");
    await expect(explanation).toHaveText(result.cookingInstruction ?? result.answer);
    const answer = await explanation.innerText();
    for (const check of checks) expect(answer).toMatch(check);
    expect(answer).toMatch(/coat\w* (?:the |your )?spoon/i);
    await expect(reply).not.toContainText(/milk|cream|butter|flour|pasta|60 ml/i);
    if (i === 2) expect(answer).not.toMatch(/tablespoon|stir in/i);
    const disclosure = reply.getByText("Source for this answer", { exact: true });
    await disclosure.click();
    await expect(reply.locator("blockquote")).toHaveText([step]);
    await expect(cooking.getByText("Step 2", { exact: true })).toBeVisible();
    await expect(cooking.locator(".cook-step-number + p")).toHaveText(step);
    expect(await session()).toEqual(active);
    const after = await read(request);
    expect(after).toEqual(before);
    if (process.env.RAG_CHEF_TEST_ARTIFACTS) {
      const path = resolve(process.env.RAG_CHEF_TEST_ARTIFACTS, `sauce-${test.info().project.name}-${i + 1}`);
      await reply.screenshot({ path: path + ".png", scale: "css" });
      writeFileSync(path + ".json", JSON.stringify({
        query, answer, recipe: source.title, step: active.step + 1, evidence: result.sourceFacts,
        kitchenRevisionBefore: before.revision, kitchenRevisionAfter: after.revision,
        pantry: after.state.pantry, kitchenUnchanged: true, cookingSessionUnchanged: true,
      }, null, 2));
    }
    await disclosure.click();
  }
});

const sauceQuestions = ["And for how long?", "How many minutes do I give it?"];
const saucePrompt = "What do I do with the sauce?";

test("Saved sauce follow-ups distinguish simmering from resting", { tag: "@sauce-timing" }, async ({ page, request, browser }, info) => {
  test.setTimeout(120_000);
  const control = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
  const report = { stub: "focused_step", browser: browser.version(), project: info.project.name, node: process.version, attempts: [] as object[] };
  const path = resolve(process.env.RAG_CHEF_TEST_ARTIFACTS!, "sauce-" + info.project.name);
  const misses: string[] = [];
  for (const timed of [true, false]) {
    if (!timed) await page.evaluate(() => localStorage.removeItem("rag-chef-cooking-v1"));
    const step = timed ? "Simmer the sauce for 8–10 minutes. Rest for 5 minutes." : "Simmer the sauce. Rest for 5 minutes.";
    const source = await importRecipe(request, timed ? "Timed Sauce" : "Untimed Sauce", [step], [{ name: "tomatoes", measure: "400 g" }]);
    await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
    await page.goto("/");
    const before = await readAfterSave(page, request);
    await page.getByRole("region", { name: "Chosen dinner" }).getByRole("button", { name: "Cook dinner" }).click();
    const cooking = page.getByRole("dialog", { name: "Cooking " + source.title });
    await cooking.getByText("Ask about this step", { exact: true }).click();
    const help = cooking.getByRole("region", { name: "Cooking step help" });
    const explanation = help.locator(".step-chef-reply .step-explanation");
    const ask = help.getByRole("button", { name: "Ask Chef about step" });
    async function submit(query: string) {
      await help.getByRole("textbox").fill(query);
      const pending = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST", { timeout: 10_000 });
      await ask.click();
      const response = await pending;
      expect(response.ok()).toBeTruthy();
      const result: ChefApiResponse = await response.json();
      await expect(explanation).toBeVisible();
      return { result, body: response.request().postDataJSON() as ChefRequest };
    }
    expect((await request.post(control, { data: { mode: "focused_step" } })).ok()).toBeTruthy();
    if (timed) await submit(saucePrompt);
    for (let index = 0; index < (timed ? 10 : 2); index++) {
      const query = sauceQuestions[index % 2];
      const attempt = { timed, query, step, pass: false, underSecond: false };
      report.attempts.push(attempt);
      try {
        const { result: previous } = await submit(saucePrompt);
        await expect(page.locator(".save-indicator")).toHaveText("Saved");
        expect((await request.post(control, { data: { mode: "focused_step", resetCalls: true } })).ok()).toBeTruthy();
        // The cooking workspace replaces the reply on each submission. Ignore the
        // previous node even when the stub returns the same text for both turns.
        const clock = await help.evaluateHandle(region => ({
          value: new Promise<number | null>(resolve => {
            region.querySelector("form")!.addEventListener("submit", () => {
              const start = performance.now();
              const selector = ".step-chef-reply .step-explanation";
              const previous = region.querySelector(selector);
              function check() {
                const reply = region.querySelector<HTMLElement>(selector);
                if (reply && reply !== previous && reply.checkVisibility({ visibilityProperty: true }) && reply.innerText.trim()) {
                  resolve(performance.now() - start);
                } else if (performance.now() - start > 10_000) resolve(null);
                else requestAnimationFrame(check);
              }
              requestAnimationFrame(check);
            }, { capture: true, once: true });
          }),
        }));
        const { result, body } = await submit(query);
        const milliseconds = await clock.evaluate(handle => handle.value);
        await clock.dispose();
        const answer = await explanation.innerText();
        const { calls } = await (await request.get(control)).json();
        const modelCalls = calls.map((call: { path: string }) => call.path).filter((path: string) => path === "/api/chat" || path === "/api/embed");
        const correct = timed
          ? result.answerStatus === "answered" && /simmer[^.]*8\s*[-–]\s*10 minutes/i.test(answer)
          : result.answerStatus === "unsupported" && /does not specify how long to simmer/i.test(answer) && !/5 minutes/i.test(answer);
        const grounded = result.resolvedContext?.recipeId === source.id && result.resolvedContext?.stepEvidenceId === "S1"
          && result.resolvedContext?.mealId === "review-dinner" && result.sourceFacts.some(fact => fact.recipeId === source.id && fact.evidenceId === "S1" && fact.fact === step);
        const pass = correct && grounded && !modelCalls.length && milliseconds !== null && !result.chefChanges.length;
        Object.assign(attempt, { history: body.history, answer, status: result.answerStatus, context: result.resolvedContext,
          facts: result.sourceFacts, modelCalls, milliseconds, pass, underSecond: pass && milliseconds! < 1000 });
        expect(body.history?.slice(-2)).toEqual([{ role: "user", content: saucePrompt }, { role: "assistant", content: previous.answer }]);
        expect(await read(request)).toEqual(before);
        if (index < 2) await help.screenshot({ path: path + "-" + (timed ? "timed" : "gap") + "-" + index + ".png" });
      } catch (error) {
        Object.assign(attempt, { error: String(error), pass: false, underSecond: false });
      } finally {
        await writeFile(path + ".json", JSON.stringify(report, null, 2));
      }
      if (!attempt.pass) misses.push(JSON.stringify(attempt));
    }
  }
  expect(misses, "Every follow-up must be grounded, visible and free of model calls").toEqual([]);
});
