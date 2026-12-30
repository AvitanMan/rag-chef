import { isKitchenWrite } from "./kitchen-requests";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { COOKING_SESSION_KEY } from "../../../app/lib/cooking-session";
import type { KitchenCommand } from "../../../app/lib/kitchen-commands";
import type { KitchenState, PlannedMeal } from "../../../app/lib/kitchen-types";
import type { Recipe, RecipeMetadata } from "../../../app/lib/recipe-types";

const TODAY = "2026-10-22";
const riceBatches: KitchenState["pantry"] = [
  { id: "cupboard-rice", name: "rice", measure: "100 g", location: "cupboard", useBy: "2026-10-25" },
  { id: "fridge-rice", name: "rice", measure: "100 g", location: "fridge", useBy: TODAY },
];
const empty = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true });
async function read(request: APIRequestContext) { return (await request.get("/api/kitchen")).json(); }
async function save(request: APIRequestContext, state: KitchenState) {
  const current = await read(request);
  expect((await request.put("/api/kitchen", { data: { revision: current.revision, state } })).ok()).toBeTruthy();
}
async function source(request: APIRequestContext, id = "fixture-tomato-rice"): Promise<Recipe> {
  return (await (await request.get("/api/recipes/catalog")).json()).recipes.find((recipe: Recipe) => recipe.id === id);
}
function meal(recipe: Recipe, date = TODAY): PlannedMeal {
  return { id: `dinner:${date}`, date, recipeId: recipe.id, recipe, title: recipe.title, baseServings: recipe.servings ?? null, servings: recipe.servings ?? null, batches: 1, ingredientOverrides: {}, locked: false, status: "planned" };
}
async function navigate(page: Page, name: string) {
  await page.locator(".side-nav, .mobile-nav").getByRole("button", { name: new RegExp(name) }).filter({ visible: true }).first().click();
}
async function chooseRice(page: Page) {
  await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: "Choose for tonight: Tomato Rice", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toBeVisible();
}
async function finalReview(page: Page) {
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  return cooking.getByRole("region", { name: "Complete dinner", exact: true });
}
async function openPlanCompletion(page: Page) {
  const card = page.locator(`#dinner-${TODAY}`);
  await card.getByText("More options", { exact: true }).click();
  await card.getByRole("button", { name: "Mark cooked without cooking mode", exact: true }).click();
  return page.getByRole("dialog", { name: "Complete dinner", exact: true });
}
function storedCookingSession(page: Page) {
  return page.evaluate(key => localStorage.getItem(key), COOKING_SESSION_KEY);
}

test.beforeEach(async ({ page, request }) => {
  await page.clock.install({ time: new Date("2026-10-22T12:00:00+03:00") });
  await save(request, empty());
});

test("choose, see missing ingredients and cook without Plan, a picker or an AI request", async ({ page, request }) => {
  let chefCalls = 0;
  page.on("request", request => { if (request.url().endsWith("/api/chef")) chefCalls++; });
  await page.goto("/"); await chooseRice(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const dinner = page.getByRole("region", { name: "Chosen dinner", exact: true });
  await expect(dinner).toContainText("Tonight’s dinner");
  await expect(dinner).toContainText("2 missing");
  await expect(dinner.getByRole("heading", { name: "Tomato Rice", exact: true })).toBeFocused();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await page.screenshot({ path: `${process.env.RAG_CHEF_TEST_ARTIFACTS}/chosen-dinner-${test.info().project.name}.png`, fullPage: true });
  await dinner.getByRole("button", { name: "Cook dinner", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true })).toBeVisible();
  expect(chefCalls).toBe(0);
  await expect.poll(async () => (await read(request)).state.meals[TODAY]?.recipeId).toBe("fixture-tomato-rice");
});

test("change and cancel keep the saved dinner; browser Back restores recipe filters", async ({ page, request }) => {
  await page.goto("/"); await chooseRice(page);
  await expect.poll(async () => (await read(request)).state.meals[TODAY]?.recipeId).toBe("fixture-tomato-rice");
  const before = await read(request);
  await page.goBack();
  await expect(page.getByRole("searchbox", { name: "Search recipes", exact: true })).toHaveValue("Tomato Rice");
  await page.goForward();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Change dinner", exact: true }).click();
  await page.getByRole("button", { name: "Cancel change", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toContainText("Tomato Rice");
  expect(await read(request)).toEqual(before);
});

test("Back closes recipe details to the filtered list and Forward restores the same recipe", async ({ page, request, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await navigate(page, "Recipes");
  const search = page.getByRole("searchbox", { name: "Search recipes" });
  await search.fill("Tomato Rice");
  const title = page.getByRole("button", { name: "Tomato Rice", exact: true });
  const detail = page.getByRole("dialog", { name: "Tomato Rice", exact: true });
  const before = await read(request);
  await title.press("Enter");
  await expect(detail).toBeVisible();
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await expect(search).toHaveValue("Tomato Rice");
  await expect(title).toBeFocused();
  await page.goForward();
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Close recipe" }).press("Escape");
  await expect(title).toBeFocused();
  await page.goForward();
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Close recipe" }).click();
  await expect(title).toBeVisible();
  await page.goBack();
  await expect(search).toHaveCount(0);
  await expect(detail).toHaveCount(0);
  expect(await read(request)).toEqual(before);
});

test("Forward skips a dinner preview with an invalid portion count and keeps Chef usable", async ({ page, request }) => {
  const before = await read(request);
  await page.goto("/");
  const pick = page.locator(".recipe-card").first().locator(".recipe-title-button");
  const detail = page.getByRole("dialog");
  await pick.click();
  await expect(detail).toBeVisible();
  await page.evaluate(() => {
    const state = history.state;
    state.ragChefNavigation.recipeDetail.instant.portions = 101;
    history.replaceState({ ...state, marker: "dinner-pick" }, "");
  });
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await page.goForward();
  await expect.poll(() => page.evaluate(() => ({
    marker: history.state.marker, hasDetail: Boolean(history.state.ragChefNavigation.recipeDetail),
  }))).toEqual({ marker: "dinner-pick", hasDetail: false });
  await expect(detail).toHaveCount(0);
  await pick.click();
  await expect(detail).toBeVisible();
  expect(await read(request)).toEqual(before);
});

test("choosing from details returns Back to the recipe list", async ({ page }) => {
  await page.goto("/");
  await navigate(page, "Recipes");
  const search = page.getByRole("searchbox", { name: "Search recipes" });
  await search.fill("Tomato Rice");
  await page.getByRole("button", { name: "Tomato Rice", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Tomato Rice", exact: true });
  await detail.getByRole("button", { name: "Choose for tonight", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner" })).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("Tomato Rice");
  await expect(detail).toHaveCount(0);
});

test("Forward to a recipe dismisses its pending dinner replacement", async ({ page, request }) => {
  const original = meal(await source(request, "fixture-beef-stew"));
  await save(request, { ...empty(), meals: { [TODAY]: original } });
  const before = await read(request);
  await page.goto("/");
  await navigate(page, "Recipes");
  const title = page.getByRole("button", { name: "Tomato Rice", exact: true });
  await title.click();
  const details = page.getByRole("dialog", { name: "Tomato Rice", exact: true });
  await details.getByRole("button", { name: "Choose for tonight", exact: true }).click();
  const replacement = page.getByRole("dialog", { name: "Replace dinner", exact: true });
  await expect(replacement).toBeVisible();
  await expect.poll(() => page.evaluate(() => history.state.ragChefNavigation.recipeDetail)).toBeUndefined();
  await page.goForward();
  await expect(details).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await page.goBack();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect(await read(request)).toEqual(before);
});

test("a saved dinner with the same recipe ID keeps its old instructions without borrowing current review or editing access", async ({ page, request }) => {
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const current = catalog.recipes.find((recipe: Recipe) => recipe.id === "fixture-tomato-rice")!;
  const oldStep = "Toast the rice before simmering.";
  const savedDinner = meal({ ...current, instructions: [oldStep, ...current.instructions.slice(1)] });
  await save(request, { ...empty(), meals: { [TODAY]: savedDinner } });
  const before = await read(request);
  const review: RecipeMetadata = {
    revision: 1, sourceContentHash: catalog.contentHashesByRecipeId[current.id], coreDinner: true, dinnerRole: "main",
    diets: { vegan: "unknown", vegetarian: "unknown", gluten_free: "unknown", low_carb: "unknown" },
    equipment: null, totalMinutes: null, provenance: {}, reviewedBy: "Test", reviewedAt: "2026-10-22T09:00:00Z",
  };
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { ...catalog, metadataByRecipeId: { [current.id]: review } } }));
  await page.goto("/");
  await navigate(page, "Recipes");
  await page.getByRole("button", { name: current.title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: current.title, exact: true });
  const badge = drawer.getByText("Core dinner, reviewed source record", { exact: true });
  const saveAmounts = drawer.getByRole("button", { name: "Save personal amounts", exact: true });
  await expect(drawer).toContainText(current.instructions[0]);
  await expect(badge).toBeVisible();
  await expect(saveAmounts).toBeEnabled();
  await drawer.getByRole("button", { name: "Close recipe", exact: true }).click();

  await navigate(page, "Chef");
  await page.getByRole("button", { name: "Recipe details", exact: true }).click();
  await expect(drawer).toContainText(oldStep);
  await expect(badge).toHaveCount(0);
  await expect(saveAmounts).toBeDisabled();
  await expect(drawer).toContainText("Open the current recipe from the recipe collection to edit personal amounts.");
  expect(await read(request)).toEqual(before);
});

test("Forward restores saved dinner amounts and drops details for a replaced dinner", async ({ page, request }) => {
  const rice = meal(await source(request));
  const state = { ...empty(), meals: { [TODAY]: { ...rice, servings: 4 } } };
  await save(request, state);
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Recipe details", exact: true });
  const detail = page.getByRole("dialog", { name: rice.title, exact: true });
  await trigger.press("Enter");
  await expect(detail).toBeVisible();
  await page.goBack();
  await expect(trigger).toBeFocused();
  await page.goForward();
  await expect(detail.getByRole("region", { name: "Planned dinner ingredients" })).toContainText("4 servings");
  await page.goBack();
  await expect(trigger).toBeFocused();
  const replacement = meal(await source(request, "fixture-beef-stew"));
  await save(request, { ...state, meals: { [TODAY]: { ...replacement, id: "new-dinner" } } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const dinner = page.getByRole("region", { name: "Chosen dinner" });
  await expect(dinner).toContainText(replacement.title);
  await page.goForward();
  await expect(dinner).toContainText(replacement.title);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("inline needs reserve other dinners and weekly shopping returns to this dinner", async ({ page, request }) => {
  const recipe = await source(request);
  await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "300 g" }, { id: "tomatoes", name: "tomatoes", measure: "4" }], meals: { [TODAY]: meal(recipe), "2026-10-23": meal(recipe, "2026-10-23") } });
  await page.goto("/");
  const needs = page.getByRole("region", { name: "Dinner shopping needs", exact: true });
  await expect(needs).toContainText("rice: 100 g");
  await page.getByRole("button", { name: "Shop for this dinner", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to dinner", exact: true }).click();
  await expect(needs).toContainText("rice: 100 g");
});

test("choosing an imported dinner compares split units and keeps conflicting source amounts for review", async ({ page, request }) => {
  const sourceRecipe = await source(request);
  const recipe = { ...sourceRecipe, title: "Greens with oat milk", ingredients: [
    { name: "lbs collard greens", measure: "2" },
    { name: "½ cup (120 ml / 4 fl oz) oat milk", measure: "" },
    { name: "¼ cup (60 ml / 2 oz) heavy cream", measure: "" },
  ] };
  await save(request, { ...empty(), pantry: [
    { id: "greens", name: "collard greens", measure: "2 lbs" },
    { id: "milk", name: "oat milk", measure: "30 ml" },
    { id: "cream", name: "heavy cream", measure: "60 ml" },
  ] });
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [recipe] } }));
  await page.goto("/");
  await navigate(page, "Recipes");
  await page.getByRole("button", { name: `Choose for tonight: ${recipe.title}`, exact: true }).click();
  const needs = page.getByRole("region", { name: "Dinner shopping needs" });
  await expect(needs).toContainText("1 covered, 1 partial, 0 missing, 1 need review");
  await expect(needs).toContainText("oat milk: 90 ml");
  await expect(needs).toContainText("¼ cup (60 ml / 2 oz)");
  await expect(needs).not.toContainText("collard greens");
  await page.getByRole("button", { name: "Shop for this dinner" }).click();
  await expect(page.getByRole("checkbox", { name: "Bought oat milk 90 ml", exact: true })).toBeVisible();
  const cream = page.locator(".shopping-item").filter({ has: page.getByText("heavy cream", { exact: true }) });
  await expect(cream).toContainText("¼ cup (60 ml / 2 oz)");
  await expect.poll(async () => (await read(request)).state.meals[TODAY]?.recipe?.ingredients).toEqual(recipe.ingredients);
});

test("finish review keeps one dialog, cancellation and reload preserve timer and source step", async ({ page, request }) => {
  const recipe = await source(request);
  await save(request, { ...empty(), pantry: riceBatches, meals: { [TODAY]: { ...meal(recipe), servings: 1 } } });
  await page.goto("/");
  const review = await finalReview(page);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  const rows = review.getByRole("list", { name: "Pantry deductions" }).getByRole("listitem");
  const deduct = review.getByRole("checkbox", { name: "Deduct pantry amounts" });
  await expect(deduct).not.toBeChecked();
  await expect(review.getByText("Pantry stays as entered.")).toBeVisible();
  await expect(rows).toHaveCount(0);
  await deduct.check();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Batch 2");
  await expect(rows).toContainText("Fridge");
  await expect(rows).toContainText("Oct 22");
  await review.getByRole("button", { name: "Back to directions", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true });
  await cooking.getByRole("button", { name: "Start 10 min from this step", exact: true }).click();
  await page.clock.fastForward(30_000);
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Resume cooking", exact: true }).click();
  await expect(cooking).toContainText("Step 2");
  await expect(cooking.getByRole("timer")).toHaveText("09:30");
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  await review.getByRole("button", { name: "Mark dinner cooked", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toContainText("Cooked");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].status).toBe("cooked");
  expect((await read(request)).state.pantry).toEqual(riceBatches);
  await page.getByRole("button", { name: "Undo cooked", exact: true }).click();
  await expect.poll(async () => (await read(request)).state.meals[TODAY].status).toBe("planned");
});

test("Plan identifies the same batches as Pantry Details and undo restores both", async ({ page, request }) => {
  await save(request, { ...empty(), pantry: riceBatches, meals: { [TODAY]: meal(await source(request)) } });
  await page.goto("/");
  await navigate(page, "Pantry");
  await page.getByRole("button", { name: "Details for rice", exact: true }).click();
  const details = page.getByRole("dialog", { name: "Details for rice" });
  await expect(details.getByRole("region", { name: "Batch 1: rice" })).toContainText("Cupboard");
  await expect(details.getByRole("region", { name: "Batch 2: rice" })).toContainText("Fridge");
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await navigate(page, "Plan");
  const review = await openPlanCompletion(page);
  const rows = review.getByRole("list", { name: "Pantry deductions" }).getByRole("listitem");
  await expect(review.getByRole("heading", { name: "Tomato Rice" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(review.getByRole("checkbox")).toBeFocused();
  await expect(review.getByRole("checkbox")).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(rows).toHaveCount(2);
  await expect(rows).toContainText(["Batch 2", "Batch 1"]);
  await expect(rows).toContainText(["Fridge", "Cupboard"]);
  await expect(rows).toContainText(["Oct 22", "Oct 25"]);
  for (const row of await rows.all()) {
    await expect(row).toContainText("rice");
    await expect(row).toContainText(/Use\s*100 g/);
    await expect(row).toContainText(/Left\s*0 g/);
  }
  await review.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await read(request)).state.meals[TODAY].status).toBe("cooked");
  const { state } = await read(request);
  expect(state.meals[TODAY].completion.deductions).toEqual([riceBatches[1], riceBatches[0]].map(stock => ({
    pantryId: stock.id, name: stock.name, location: stock.location, useBy: stock.useBy, before: "100 g", after: "0 g",
  })));
  expect(state.pantry).toEqual(riceBatches.map(stock => ({ ...stock, measure: "0 g" })));
  const dinner = page.getByRole("region", { name: "Chosen dinner" });
  await dinner.getByRole("button", { name: "Weekly shopping" }).click();
  await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
  await navigate(page, "Chef");
  await dinner.getByRole("button", { name: "Undo cooked" }).click();
  await expect.poll(async () => (await read(request)).state.pantry).toEqual(riceBatches);
});

test("completing dinner from Plan focuses the cooked dinner and preserves another dinner’s progress", async ({ page, request }) => {
  const rice = meal(await source(request));
  const pasta = meal(await source(request, "fixture-cheese-pasta"), "2026-10-23");
  await save(request, { ...empty(), meals: { [TODAY]: rice, [pasta.date]: pasta } });
  await page.goto("/");
  await navigate(page, "Plan");
  await page.getByRole("button", { name: /^Cook Cheese Pasta / }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Cheese Pasta", exact: true });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await expect(cooking).toContainText("Stir in the cheese.");
  await cooking.getByRole("button", { name: /Exit cooking/ }).click();
  const progress = await storedCookingSession(page);
  expect(progress).not.toBeNull();

  const review = await openPlanCompletion(page);
  await review.getByRole("button", { name: "Mark dinner cooked", exact: true }).press("Enter");
  const dinner = page.getByRole("region", { name: "Chosen dinner", exact: true });
  await expect(dinner.getByRole("heading", { name: rice.title, exact: true })).toBeFocused();
  await expect.poll(async () => (await read(request)).state.meals[TODAY].status).toBe("cooked");
  expect((await read(request)).state.meals[pasta.date]).toEqual(pasta);
  expect(await storedCookingSession(page)).toBe(progress);
  await page.getByRole("button", { name: "Resume cooking", exact: true }).click();
  await expect(cooking).toContainText("Stir in the cheese.");
});

for (const replacement of [true, false]) {
  test(`changed pantry deductions require a fresh choice after a reviewed batch is ${replacement ? "replaced" : "removed"}`, async ({ page, request }) => {
    const dinner = meal(await source(request));
    const original = { ...riceBatches[0], measure: "300 g" };
    const newBatch = { ...riceBatches[1], measure: "1 kg" };
    const unrelated = { id: "oregano", name: "oregano", measure: "1 tsp" };
    const state = { ...empty(), meals: { [TODAY]: dinner }, pantry: [original] };
    await save(request, state);
    await page.goto("/");
    const review = await finalReview(page);
    const deduct = review.getByRole("checkbox", { name: "Deduct pantry amounts", exact: true });
    const confirm = review.getByRole("button", { name: "Mark dinner cooked", exact: true });
    const rows = review.getByRole("list", { name: "Pantry deductions" }).getByRole("listitem");
    await deduct.check();
    await expect(rows).toHaveText([/Cupboard.*Use\s*200 g\s*Left\s*100 g/]);

    // Simulate the second cook saving a pantry edit, followed by the first tab regaining focus.
    await save(request, { ...state, pantry: [original, unrelated] });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    // Behind the dialog, the Pantry count stays updated after the temporary refresh status clears.
    await expect(page.getByRole("button", { name: "Pantry, 2 ingredients", exact: true, includeHidden: true }).first()).toBeAttached();
    await expect(deduct).toBeChecked();
    await expect(confirm).toBeEnabled();

    const pantry = replacement ? [newBatch, unrelated] : [unrelated];
    await save(request, { ...state, pantry });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(review.getByText(/Pantry changed/i)).toBeVisible();
    await expect(rows).toHaveCount(0);
    await expect(confirm).toHaveCount(0);
    if (replacement) {
      await expect(deduct).not.toBeChecked();
      await deduct.check();
      await expect(rows).toHaveText([/Fridge.*Use\s*200 g\s*Left\s*800 g/]);
    } else {
      await expect(review).toContainText("No compatible, measured pantry stock to deduct.");
      await review.getByRole("button", { name: "Keep pantry as entered", exact: true }).click();
    }
    await expect(confirm).toBeEnabled();
    expect((await read(request)).state.meals[TODAY].status).toBe("planned");
    await confirm.click();
    await expect.poll(async () => (await read(request)).state.meals[TODAY].status).toBe("cooked");
    const saved = (await read(request)).state;
    expect(saved.pantry).toEqual(replacement ? [{ ...newBatch, measure: "800 g" }, unrelated] : [unrelated]);
    expect(saved.meals[TODAY].completion.deductions).toEqual(replacement ? [{
      pantryId: newBatch.id, name: newBatch.name, location: newBatch.location, useBy: newBatch.useBy,
      before: "1 kg", after: "800 g",
    }] : []);
  });
}

test("restoring the original pantry batch keeps the decision with the cook", async ({ page, request }) => {
  const dinner = meal(await source(request));
  const state = { ...empty(), meals: { [TODAY]: dinner }, pantry: [riceBatches[0]] };
  await save(request, state);
  await page.goto("/");
  const review = await finalReview(page);
  const deduct = review.getByRole("checkbox", { name: "Deduct pantry amounts" });
  await deduct.check();
  await save(request, { ...state, pantry: [] });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(deduct).toHaveCount(0);
  await save(request, state);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(deduct).toBeVisible();
  await expect(deduct).not.toBeChecked();
  await expect(review.getByRole("button", { name: "Mark dinner cooked" })).toHaveCount(0);
  await review.getByRole("button", { name: "Keep pantry as entered" }).click();
  await review.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await read(request)).state.meals[TODAY].status).toBe("cooked");
  expect((await read(request)).state.pantry).toEqual(state.pantry);
});

test("completion survives dual storage failure and retry deducts only once", async ({ page, request }) => {
  const recipe = await source(request);
  const pantry = ["rice-z", "rice-a"].map(id => ({ id, name: "rice", measure: "150 g" }));
  await save(request, { ...empty(), pantry, meals: { [TODAY]: meal(recipe) } });
  await page.goto("/");
  const review = await finalReview(page);
  const rows = review.getByRole("list", { name: "Pantry deductions" }).getByRole("listitem");
  await review.getByRole("checkbox").check();
  await expect(rows).toHaveCount(2);
  await expect(rows).toContainText(["Batch 2", "Batch 1"]);
  await expect(rows).toContainText(["Unsorted", "Unsorted"]);
  await expect(rows).toContainText(["No date entered", "No date entered"]);
  await expect(rows).toContainText([/Use\s*150 g\s*Left\s*0 g/, /Use\s*50 g\s*Left\s*100 g/]);
  const reviewedRows = await rows.allTextContents();
  const progress = await storedCookingSession(page);
  expect(progress).not.toBeNull();
  await page.evaluate(() => {
    (window as unknown as { restoreStorage: typeof Storage.prototype.setItem }).restoreStorage = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
  });
  const attempts: KitchenCommand[] = [];
  let writesBlocked = true;
  await page.route("**/api/kitchen**", route => {
    if (!isKitchenWrite(route.request())) return route.continue();
    attempts.push(route.request().postDataJSON());
    if (writesBlocked) return route.fulfill({ status: 503, json: { error: { message: "Unavailable" } } });
    return route.continue();
  });
  await review.getByRole("button", { name: "Mark dinner cooked", exact: true }).click();
  await expect(page.locator(".save-indicator")).toHaveText("Save failed");
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({ type: "CompleteDinner", commandId: expect.any(String), date: TODAY, deductStock: true });
  await expect(review.getByRole("button", { name: "Retry save", exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: "Back to directions", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(review).toBeVisible();
  await page.getByRole("button", { name: /Exit cooking/ }).click();
  await expect(rows).toHaveText(reviewedRows);
  expect(await storedCookingSession(page)).toBe(progress);
  expect((await read(request)).state.meals[TODAY].status).toBe("planned");
  await page.evaluate(() => { Storage.prototype.setItem = (window as unknown as { restoreStorage: typeof Storage.prototype.setItem }).restoreStorage; });
  writesBlocked = false;
  await review.getByRole("button", { name: "Retry save", exact: true }).click();
  const dinner = page.getByRole("region", { name: "Chosen dinner", exact: true });
  await expect(dinner).toContainText("Cooked");
  await expect(dinner.getByRole("heading", { name: recipe.title, exact: true })).toBeFocused();
  await expect.poll(() => storedCookingSession(page)).toBeNull();
  await expect.poll(async () => (await read(request)).state.pantry).toEqual([
    { ...pantry[0], measure: "100 g" }, { ...pantry[1], measure: "0 g" },
  ]);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
});

test("unknown yields use editable batches and multiple methods are selected inline", async ({ page, request }, info) => {
  const soup = await source(request, "fixture-unknown-soup");
  await save(request, { ...empty(), meals: { [TODAY]: meal(soup) } });
  await page.goto("/");
  const dinner = page.getByRole("region", { name: "Chosen dinner", exact: true });
  await expect(dinner).toContainText("1 recipe batches");
  await dinner.getByText("Adjust amounts", { exact: true }).click();
  await dinner.getByLabel("Dinner portions", { exact: true }).fill("2");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].batches).toBe(2);
  expect((await read(request)).state.meals[TODAY].recipe).toEqual(soup);
  const recipe = { ...await source(request), instructions: ["Stovetop", "Simmer for 10 minutes.", "Oven", "Bake for 20 minutes."] };
  await save(request, { ...empty(), meals: { [TODAY]: meal(recipe) } });
  await page.reload();
  const cookDinner = page.getByRole("button", { name: "Cook dinner", exact: true });
  const actions = page.getByRole("region", { name: "Choose cooking method", exact: true });
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await dinner.getByRole("button", { name: "Recipe details" }).press("Enter");
    const drawer = page.getByRole("dialog", { name: "Tomato Rice", exact: true });
    const stovetop = drawer.getByRole("button", { name: "Stovetop", exact: true });
    const oven = drawer.getByRole("button", { name: "Oven", exact: true });
    await expect(stovetop).toHaveAttribute("aria-pressed", "true");
    await oven.press("Enter");
    await expect(oven).toHaveAttribute("aria-pressed", "true");
    await expect(stovetop).toHaveAttribute("aria-pressed", "false");
    await expect(drawer.getByRole("button", { name: "Start cooking using Oven" })).toBeVisible();
    await drawer.getByRole("button", { name: "Close recipe" }).press("Enter");
    await page.mouse.move(0, 0);
    const normal = await cookDinner.evaluate(button => {
      const { color, backgroundColor } = getComputedStyle(button);
      return { color, backgroundColor };
    });
    await cookDinner.press("Enter");
    const methods = actions.getByRole("button", { name: /^Cook with / });
    await expect(methods).toHaveCount(2);
    for (const method of await methods.all()) {
      await expect(method).toHaveCSS("color", normal.color);
      await expect(method).toHaveCSS("background-color", normal.backgroundColor);
    }
    await actions.screenshot({ path: info.outputPath(`saved-methods-${theme}.png`) });
    if (theme === "light") await actions.getByRole("button", { name: "Cancel method selection" }).press("Enter");
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Cook with Oven", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true });
  await expect(cooking.locator("header")).toContainText("Oven");
  await expect(cooking.locator("header")).toContainText("1 / 1");
  await expect(cooking).toContainText("Bake for 20 minutes.");
  await expect(cooking).not.toContainText("Simmer for 10 minutes.");
});

test("finishing unplanned cooking leaves plan and pantry untouched", async ({ page, request }) => {
  await page.goto("/"); await navigate(page, "Recipes");
  await page.getByRole("button", { name: "View Cheese Pasta", exact: true }).click();
  await page.getByRole("button", { name: "Start cooking", exact: true }).click();
  const before = await read(request);
  const cooking = page.getByRole("dialog", { name: "Cooking Cheese Pasta", exact: true });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  await cooking.getByRole("button", { name: "Finish session", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await read(request)).toEqual(before);
});
