import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import { EMPTY_KITCHEN, type PantryStock, type PlannedMeal } from "../../../app/lib/kitchen-types";
import { householdDate } from "../../../app/lib/private-storage";
import type { RecipeUpdateApplyRequest } from "../../../app/lib/recipe-update-contract";
import type { Recipe } from "../../../app/lib/recipe-types";
import { test } from "./cooking-fixture";
import { navigate, readAfterSave, saved } from "./pending-kitchen-outbox";

const today = householdDate("Asia/Jerusalem");
const title = "Recipe Review Rice";
const oldSteps = ["Stovetop", "Rinse the rice.", "Simmer until tender."];
const newSteps = ["Oven", "Rinse the rice.", "Bake until tender."];
const rice = (grams: number) => [{ name: "rice", measure: grams + " g" }];
const compare = (page: Page) => page.getByRole("button", { name: "Compare with catalog" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Compare recipes" });

async function openSaved(page: Page, request: APIRequestContext, meal: PlannedMeal, pantry: PantryStock[] = []) {
  const { revision } = await saved(request);
  const state = { ...EMPTY_KITCHEN, migratedLegacy: true, pantry, meals: { [today]: meal } };
  const response = await request.put("/api/kitchen", { data: { state, revision } });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto("/");
  await expect(compare(page)).toBeEnabled();
  return readAfterSave(page, request);
}

function previous(current: Recipe) {
  return createPlannedMeal(today, { ...current, instructions: oldSteps, ingredients: rice(200) });
}

test("compare an older dinner with its approved recipe and keep the saved directions", async ({ page, request, importRecipe }, info) => {
  const current = await importRecipe(title, newSteps, rice(250));
  const before = await openSaved(page, request, previous(current));
  const sent: string[] = [];
  page.on("request", r => { if (r.method() !== "GET") sent.push(new URL(r.url()).pathname); });
  await compare(page).press("Enter");
  const review = dialog(page);
  await expect(review.getByRole("heading", { name: "Recipe changes" })).toBeVisible();
  const differences = review.locator("dl");
  for (const line of ["rice", "200 g", "250 g", "Stovetop", "Oven", "Simmer until tender.", "Bake until tender."]) {
    await expect(differences).toContainText(line);
  }
  await expect(differences).not.toContainText("Rinse the rice.");
  await expect(review).toContainText("rice · 200 g → 250 g · 50 g more");
  const credits = review.getByRole("link", { name: current.source.name, exact: true });
  await expect(credits).toHaveCount(2);
  for (const link of await credits.all()) await expect(link).toHaveAttribute("href", current.sourceUrl);
  await page.screenshot({ path: info.outputPath("recipe-comparison.png"), scale: "css", animations: "disabled" });
  if (info.project.name === "mobile") {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: "dark" });
  }
  expect(await review.getByRole("region").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await review.getByRole("button", { name: "Keep saved recipe" }).click();
  await expect(compare(page)).toBeFocused();
  expect(sent).toEqual(["/api/kitchen/recipe-update/preview"]);
  expect(await saved(request)).toEqual(before);
  await page.getByRole("button", { name: "Recipe details", exact: true }).click();
  const details = page.getByRole("dialog", { name: title });
  await expect(details).toContainText("Simmer until tender.");
  await expect(details).not.toContainText("Bake until tender.");
});

test("an image change or missing catalog entry offers no replacement", async ({ page, request }) => {
  const data: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
  const recipe = data.recipes.find(r => r.id === "fixture-tomato-rice")!;
  for (const missing of [false, true]) {
    const copy = { ...recipe, image: "https://example.invalid/other.jpg", ...(missing ? { id: "unavailable-recipe" } : {}) };
    const before = await openSaved(page, request, createPlannedMeal(today, copy));
    await compare(page).click();
    await expect(dialog(page)).toContainText(missing ? "No approved version" : "The cooking details match");
    await expect(dialog(page).getByRole("button", { name: /Replace/ })).toHaveCount(0);
    await expect(dialog(page).getByRole("link")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(compare(page)).toBeFocused();
    expect(await saved(request)).toEqual(before);
  }
});

test("a stocked pantry absorbs a recipe change without a weekly shortage", async ({ page, request }, info) => {
  const data: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
  const recipe = data.recipes.find(r => r.id === "fixture-tomato-rice")!;
  const meal = createPlannedMeal(today, {
    ...recipe, ingredients: [...rice(150), recipe.ingredients[1]],
    instructions: [recipe.instructions[0], "Simmer the rice and tomatoes for 8 minutes."],
  });
  const before = await openSaved(page, request, meal, [{ id: "rice", name: "rice", measure: "200 g" }]);
  await compare(page).click();
  const review = dialog(page);
  await expect(review).toContainText("No change to the weekly list.");
  await expect(review.locator("dl")).toContainText("150 g");
  await expect(review.locator("dl")).toContainText("200 g");
  await expect(review).toContainText("Original test fixtures");
  await page.screenshot({ path: info.outputPath("recipe-stocked.png"), scale: "css", animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(compare(page)).toBeFocused();
  expect(await saved(request)).toEqual(before);
});

const approve = (page: Page) => page.getByRole("button", { name: "Replace recipe", exact: true });
const reviewButton = (page: Page) => page.getByRole("button", { name: "Review replacement", exact: true });
const reviewDialog = (page: Page) => page.getByRole("dialog", { name: "Review replacement" });

async function reviewReplacement(page: Page) {
  await compare(page).click();
  await expect(approve(page)).toHaveCount(0);
  await reviewButton(page).press("Enter");
  await expect(reviewDialog(page).getByRole("heading", { name: "Review replacement" })).toBeFocused();
  await expect(approve(page)).toBeInViewport();
}

async function oldTomatoDinner(request: APIRequestContext) {
  const { recipes }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
  const recipe = recipes.find(r => r.id === "fixture-tomato-rice")!;
  return createPlannedMeal(today, { ...recipe, ingredients: [...rice(150), recipe.ingredients[1]], instructions: oldSteps });
}

test("replacement requires review, adds exactly 50 g to Shopping and replays a lost receipt once", async ({ page, request, importRecipe }) => {
  const current = await importRecipe(title, newSteps, rice(250));
  const before = await openSaved(page, request, previous(current));
  await reviewReplacement(page);
  await expect(reviewDialog(page)).toContainText("rice · 200 g → 250 g · 50 g more");
  await page.keyboard.press("Escape");
  await expect(compare(page)).toBeFocused();
  expect(await saved(request)).toEqual(before);
  await reviewReplacement(page);
  const attempts: RecipeUpdateApplyRequest[] = [];
  await page.route("**/api/kitchen/recipe-update/apply", async route => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length > 1) return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort("failed");
  });
  await approve(page).click();
  const retry = reviewDialog(page).getByRole("button", { name: "Retry save" });
  await expect(retry).toBeVisible();
  const committed = await saved(request);
  expect(committed.revision).toBe(before.revision + 1);
  expect(committed.state?.meals[today].recipe).toEqual(current);
  expect(committed.state?.pantry).toEqual([]);
  const replay = page.waitForResponse(r => r.url().endsWith("/recipe-update/apply") && r.ok());
  await retry.click();
  expect(await (await replay).json()).toMatchObject({ replayed: true });
  await expect(reviewDialog(page)).toHaveCount(0);
  expect(attempts).toEqual([{ review: expect.any(Object), commandId: expect.any(String) }, attempts[0]]);
  await expect(page.getByRole("region", { name: "Dinner shopping needs" })).toContainText("rice: 250 g");
  await page.getByRole("button", { name: "Shop for this dinner" }).click();
  await expect(page.getByRole("checkbox", { name: "Bought rice 250 g", exact: true })).toBeVisible();
  expect(await readAfterSave(page, request)).toEqual(committed);
});

test("review names the saved yield and personal amounts that would reset, then cancel preserves them", async ({ page, request }, info) => {
  const meal = await oldTomatoDinner(request);
  meal.baseServings = 4;
  meal.servings = 2;
  meal.planningIngredients![0].measure = "300 g";
  meal.personalAmountIndices = [0];
  meal.ingredientOverrides = { 1: "5" };
  const before = await openSaved(page, request, meal);
  await reviewReplacement(page);
  const review = reviewDialog(page);
  await expect(review).toContainText("Recipe yield 4 → 2");
  await expect(review).toContainText("rice · 150 g · Personal amount");
  await expect(review).toContainText("tomato · 5 · Dinner override");
  await expect(review).toContainText("rice · 200 g");
  await expect(review).toContainText("tomato · 2");
  await page.screenshot({ path: info.outputPath("recipe-replacement.png"), scale: "css", animations: "disabled" });
  await review.getByRole("button", { name: "Keep saved recipe" }).click();
  await expect(compare(page)).toBeFocused();
  expect(await saved(request)).toEqual(before);
});

test("locked meals and an active saved method cannot be replaced", async ({ page, request }) => {
  const meal = await oldTomatoDinner(request);
  const locked = await openSaved(page, request, { ...meal, locked: true });
  await compare(page).click();
  await expect(dialog(page)).toContainText("Unlock this dinner");
  await expect(reviewButton(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await saved(request)).toEqual(locked);

  const before = await openSaved(page, request, meal);
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice" });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: /Exit cooking/ }).click();
  await compare(page).click();
  await expect(dialog(page)).toContainText("Resume cooking");
  await expect(reviewButton(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Resume cooking" }).click();
  await expect(cooking).toContainText("Simmer until tender.");
  expect(await saved(request)).toEqual(before);
});

test("a newer kitchen revision invalidates an open review without replacing the dinner", async ({ page, request }) => {
  const meal = await oldTomatoDinner(request);
  const before = await openSaved(page, request, meal);
  await reviewReplacement(page);
  const state = { ...before.state, pantry: [{ id: "new-rice", name: "rice", measure: "175 g" }] };
  expect((await request.put("/api/kitchen", { data: { state, revision: before.revision } })).ok()).toBe(true);
  const updated = await saved(request);
  await approve(page).click();
  await expect(reviewDialog(page).getByRole("alert")).toContainText("changed");
  await expect(approve(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Dinner shopping needs" })).not.toContainText("rice:");
  expect(await saved(request)).toEqual(updated);
});

test("a session started in another tab after review protects the original method", async ({ page, request }) => {
  const before = await openSaved(page, request, await oldTomatoDinner(request));
  await reviewReplacement(page);
  const other = await page.context().newPage();
  await other.goto("/");
  await other.getByRole("button", { name: "Cook dinner", exact: true }).click();
  await expect(other.getByRole("dialog", { name: "Cooking Tomato Rice" })).toContainText("Rinse the rice.");
  await expect(reviewDialog(page)).toContainText("Resume cooking");
  await expect(approve(page)).toHaveCount(0);
  await other.close();
  expect(await saved(request)).toEqual(before);
});

test("Plan opens the saved dinner for comparison and a confirmed update keeps stock intact", async ({ page, request }) => {
  const meal = await oldTomatoDinner(request);
  const before = await openSaved(page, request, meal, [{ id: "rice", name: "rice", measure: "100 g" }]);
  await navigate(page, "Plan");
  const card = page.locator("#dinner-" + today);
  await card.getByRole("button", { name: /^Open Tomato Rice/ }).click();
  await page.getByRole("button", { name: "View saved dinner", exact: true }).click();
  await reviewReplacement(page);
  await expect(reviewDialog(page)).toContainText("rice · 50 g → 100 g · 50 g more");
  await approve(page).click();
  await expect(reviewDialog(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Chosen dinner" }).getByRole("heading", { name: "Tomato Rice", exact: true })).toBeFocused();
  const after = await readAfterSave(page, request);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state.pantry).toEqual(before.state.pantry);
  expect(after.state.meals[today].id).not.toEqual(meal.id);
  await page.getByRole("button", { name: "Back to plan", exact: true }).click();
  await expect(card).toBeFocused();
});

test("choosing the same recipe in Recipes cannot skip its version review", async ({ page, request }) => {
  const before = await openSaved(page, request, await oldTomatoDinner(request));
  await navigate(page, "Recipes");
  await page.getByRole("button", { name: "Choose for tonight: Tomato Rice", exact: true }).click();
  const prompt = page.getByRole("dialog", { name: "Replace dinner" });
  await expect(prompt).toContainText("Compare with catalog");
  await expect(prompt.getByRole("button", { name: "Replace dinner" })).toHaveCount(0);
  await prompt.getByRole("button", { name: "Keep current dinner" }).click();
  expect(await saved(request)).toEqual(before);
});
