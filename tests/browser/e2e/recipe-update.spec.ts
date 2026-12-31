import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import { EMPTY_KITCHEN, type PantryStock, type PlannedMeal } from "../../../app/lib/kitchen-types";
import { householdDate } from "../../../app/lib/private-storage";
import type { Recipe } from "../../../app/lib/recipe-types";
import { test } from "./cooking-fixture";
import { readAfterSave, saved } from "./pending-kitchen-outbox";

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
