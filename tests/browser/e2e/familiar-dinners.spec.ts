import { expect, test, type Page } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { isKitchenWrite } from "./kitchen-requests";
import { navigate, saved } from "./pending-kitchen-outbox";

const TODAY = "2026-10-22";
function riceDinner(id: string, title: string, grams: number): Recipe {
  return {
    id, title, image: null, category: "Dinner", cuisine: "Test kitchen", servings: 2, tags: [],
    source: { name: "Original test recipes", url: "https://example.test/dinners" },
    sourceUrl: "https://example.test/dinners",
    ingredients: [{ name: "rice", measure: `${grams} g` }, { name: "tomato", measure: "2" }],
    instructions: ["Cook the rice and tomato."],
  };
}

const rice = riceDinner("test-tomato-rice", "Tomato Rice", 200);
const salad = riceDinner("test-rice-salad", "Tomato Rice Salad", 50);
const skillet = riceDinner("test-rice-skillet", "Tomato Rice Skillet", 50);
const recipes = [rice, salad, skillet];
const filterName = "Pantry covers all amounts";

function cooked(date: string, recipe: Recipe) {
  return { ...createPlannedMeal(date, recipe), status: "cooked" as const,
    completion: { id: `cooked-${date}`, at: `${date}T18:00:00.000Z`, deductions: [] } };
}

const titles = (page: Page) => page.locator(".catalog-browser .recipe-title-button");
const collection = (page: Page, name: string) => page.getByRole("group", { name: "Recipe collections" }).getByRole("button", { name, exact: true });
const filters = (page: Page) => page.locator(".catalog-filter-options > summary");
const pantryFilter = (page: Page) => page.getByRole("checkbox", { name: filterName, exact: true });
const riceCard = (page: Page) => page.locator(".catalog-browser .recipe-card").filter({ has: page.getByRole("button", { name: rice.title, exact: true }) });

test.beforeEach(async ({ page, request }) => {
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00+03:00`));
  const planned = createPlannedMeal("2026-10-23", rice);
  const meals = [planned, cooked("2026-10-19", rice), cooked("2026-10-20", skillet), cooked("2026-10-21", rice)];
  const state: KitchenState = {
    schemaVersion: 2, migratedLegacy: true, shoppingChecked: {}, favoriteRecipeIds: recipes.map(recipe => recipe.id),
    meals: Object.fromEntries(meals.map(meal => [meal.date, meal])),
    pantry: [{ id: "rice", name: "rice", measure: "340 g" }, { id: "tomato", name: "tomato", measure: "8" }],
  };
  const { revision } = await saved(request);
  const put = await request.put("/api/kitchen", { data: { revision, state } });
  expect(put.ok(), await put.text()).toBeTruthy();
  // The short salad is unreviewed, the reviewed skillet takes longer, and the short reviewed rice is understocked.
  const metadataByRecipeId = Object.fromEntries(recipes.map(recipe => [recipe.id, {
    coreDinner: recipe !== salad, dinnerRole: "main", diets: {}, equipment: [],
    totalMinutes: recipe === skillet ? 40 : 15,
    provenance: { totalMinutes: { basis: "source", evidence: "Synthetic fixture time." } },
  }]));
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes, metadataByRecipeId } }));
  await page.goto("/");
  await navigate(page, "Recipes");
  await collection(page, "Favorites").click();
});

test("Favorites ranks measured results and exact titles, while Cook again keeps recent cooked order", async ({ page }) => {
  await expect(titles(page)).toHaveText([salad.title, skillet.title, rice.title]);
  await expect(riceCard(page).locator(".estimate-outcome")).toHaveText("Needs 60 g more rice");
  const search = page.getByRole("searchbox", { name: "Search recipes" });
  await search.fill("Tomato Rice");
  await expect(titles(page)).toHaveText([rice.title, salad.title, skillet.title]);
  await collection(page, "Cook again").click();
  await expect(titles(page)).toHaveText([rice.title, skillet.title]);
  await search.fill("Skillet");
  await expect(titles(page)).toHaveText([skillet.title]);
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(titles(page)).toHaveText([rice.title, skillet.title]);
});

test("pantry coverage composes with review, time and search and clears independently", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search recipes" });
  await search.fill("Tomato Rice");
  await filters(page).click();
  const covered = pantryFilter(page);
  await expect(covered).not.toBeChecked();
  await covered.check();
  await expect(titles(page)).toHaveText([salad.title, skillet.title]);
  await expect(page.locator(".catalog-count")).toHaveText("2 of 3 recipes");
  await collection(page, "Cook again").click();
  await expect(covered).toBeChecked();
  await expect(titles(page)).toHaveText([skillet.title]);
  await expect(page.locator(".catalog-count")).toHaveText("1 of 2 recipes");
  await collection(page, "Favorites").click();
  const reviewed = page.getByRole("checkbox", { name: "Reviewed dinners" });
  const minutes = page.getByRole("spinbutton", { name: "Maximum total minutes" });
  await reviewed.check();
  await expect(titles(page)).toHaveText([skillet.title]);
  await minutes.fill("20");
  await expect(titles(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Clear pantry filter" }).click();
  await expect(covered).not.toBeChecked();
  await expect(search).toHaveValue("Tomato Rice");
  await expect(reviewed).toBeChecked();
  await expect(minutes).toHaveValue("20");
  await expect(titles(page)).toHaveText([rice.title]);
  for (const other of ["All recipes", "Everyday dinners"]) {
    await covered.check();
    await collection(page, other).click();
    await expect(covered).toHaveCount(0);
    await collection(page, "Favorites").click();
    await expect(covered).not.toBeChecked();
  }
});

test("selected date and portions update estimates and pantry-filtered results locally", async ({ page, request }) => {
  const before = await saved(request);
  const unexpectedRequests: string[] = [];
  page.on("request", req => {
    if (isKitchenWrite(req) || new URL(req.url()).pathname === "/api/chef") unexpectedRequests.push(req.url());
  });
  const estimate = riceCard(page).locator(".estimate-outcome");
  await expect(estimate).toHaveText("Needs 60 g more rice");
  await page.locator(".catalog-plan-controls .dinner-context > summary").click();
  const portions = page.getByRole("spinbutton", { name: "Chef portions" });
  await portions.fill("4");
  await portions.press("Enter");
  await expect(estimate).toHaveText("Needs 260 g more rice");
  const day = page.getByLabel("Dinner day", { exact: true });
  await day.fill("2026-10-29");
  await expect(estimate).toHaveText("Needs 60 g more rice");
  await portions.fill("2");
  await portions.press("Enter");
  await expect(estimate).toHaveText("Known quantities are covered.");
  await filters(page).click();
  await pantryFilter(page).check();
  await expect(riceCard(page)).toBeVisible();
  await day.fill(TODAY);
  await expect(riceCard(page)).toHaveCount(0);
  await portions.fill("1");
  await portions.press("Enter");
  await expect(estimate).toHaveText("Known quantities are covered.");
  await expect(pantryFilter(page)).toBeChecked();
  expect(unexpectedRequests).toEqual([]);
  expect(await saved(request)).toEqual(before);
});

test("the familiar dinner filter is keyboard operable and the estimate is visible before the choice", async ({ page, isMobile }) => {
  const search = page.getByRole("searchbox", { name: "Search recipes" });
  await search.fill("Tomato Rice");
  const viewports = isMobile ? [[320, 568], [390, 844]] : [[1440, 900]];
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await filters(page).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(pantryFilter(page)).toBeFocused();
    await page.keyboard.press("Space");
    await expect(titles(page)).toHaveText([salad.title, skillet.title]);
    await page.keyboard.press("Space");
    await expect(titles(page).first()).toHaveText(rice.title);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    const row = riceCard(page);
    const choice = row.getByRole("button", { name: `Choose for tonight: ${rice.title}`, exact: true });
    await row.getByRole("button", { name: rice.title, exact: true }).focus();
    for (let stops = 0; stops < 12 && !await choice.evaluate(el => el === document.activeElement); stops++) {
      await page.keyboard.press("Tab");
    }
    await expect(choice).toBeFocused();
    const outcome = row.locator(".estimate-outcome");
    await expect(outcome).toHaveText("Needs 60 g more rice");
    const [summary, action, nav] = await Promise.all([outcome.boundingBox(), choice.boundingBox(), page.locator(".mobile-nav").boundingBox()]);
    expect(summary!.y).toBeGreaterThanOrEqual(0);
    if (isMobile) expect(summary!.y + summary!.height).toBeLessThanOrEqual(action!.y);
    else expect(summary!.y + summary!.height).toBeLessThanOrEqual(height);
    expect(action!.y + action!.height).toBeLessThanOrEqual(nav?.y ?? height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});
