import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createPlannedMeal, weekStart } from "../../../app/lib/kitchen-state";
import { DEMO_RECIPES } from "../../../app/lib/demo-recipes";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { shoppingForWeek } from "../../../app/lib/shopping-purchases";
import { isKitchenWrite } from "./kitchen-requests";
import { navigate, readAfterSave, saved } from "./pending-kitchen-outbox";
import { openPantryAdd } from "./pantry-helpers";

const TODAY = "2026-10-22";
const FRIDAY = "2026-10-23";
const NEXT_TUESDAY = "2026-10-27";
const empty = (): KitchenState => ({ schemaVersion: 2, migratedLegacy: true, meals: {}, pantry: [], shoppingChecked: {} });

async function save(request: APIRequestContext, state: KitchenState) {
  const current = await saved(request);
  const response = await request.put("/api/kitchen", { data: { revision: current.revision, state } });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function dinners(request: APIRequestContext, date = TODAY, otherDate = FRIDAY) {
  const response = await request.get("/api/recipes/catalog");
  expect(response.ok()).toBeTruthy();
  const { recipes }: { recipes: Recipe[] } = await response.json();
  const rice = createPlannedMeal(date, recipes.find(recipe => recipe.id === "fixture-tomato-rice")!);
  const salmon = createPlannedMeal(otherDate, recipes.find(recipe => recipe.id === "fixture-fish-bowl")!);
  return { rice, salmon };
}

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function origin(page: Page) {
  return page.getByRole("region", { name: "Dinner shopping context", exact: true });
}

async function openShopping(page: Page) {
  await page.getByRole("region", { name: "Chosen dinner", exact: true }).getByRole("button", { name: "Shop for this dinner", exact: true }).click();
  await expect(button(page, "For this dinner")).toHaveAttribute("aria-pressed", "true");
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: new Date(`${TODAY}T12:00:00+03:00`) });
});

const chickpeaLine = "150 g of dry or 500 g of cooked chickpeas";
const chickpeaStew: Recipe = { ...DEMO_RECIPES[0], id: "fixture-chickpea-stew", title: "Chickpea Stew", servings: 6,
  ingredients: [{ name: chickpeaLine, measure: "" }], instructions: ["If using dry chickpeas, wash, then soak for 12 hours, then cook until soft."] };

const garbanzoStew: Recipe = { ...DEMO_RECIPES[0], id: "fixture-garbanzo-stew", title: "Garbanzo Bean Stew", servings: 4,
  ingredients: [{ name: "cooked chickpeas (garbanzo beans), drained or 1 can (15 ounces) chickpeas, rinsed and drained", measure: "2 cups" }],
  instructions: ["Add chickpeas, tomatoes, stock, salt and pepper."] };

test("a pasted 15 oz garbanzo can finds the stew and waits for the cook’s choice", async ({ page, request }) => {
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [garbanzoStew] } }));
  await save(request, empty());
  await page.goto("/");
  await navigate(page, "Pantry");
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient" }).fill("1 (15 oz) can of garbanzo beans");
  await button(page, "Add to pantry").click();
  const preview = page.getByRole("dialog", { name: "Review pantry ingredients" });
  await expect(preview.getByRole("textbox", { name: "Ingredient 1", exact: true })).toHaveValue("canned chickpeas (15 oz)");
  await expect(preview.getByRole("textbox", { name: "Amount 1", exact: true })).toHaveValue("1 can");
  await preview.getByRole("button", { name: "Confirm ingredients" }).click();
  await button(page, "Use canned chickpeas (15 oz) tonight").click();
  await button(page, "Find dinners").click();
  await button(page, "Choose for tonight: Garbanzo Bean Stew").click();
  await button(page, "Choose chickpea form").click();
  const dialog = page.getByRole("dialog", { name: "Choose chickpea form" });
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(0);
  await dialog.getByRole("radio", { name: /^Canned chickpeas \(15 oz\)/ }).check();
  await dialog.getByRole("button", { name: "Save chickpea choice" }).click();
  await openShopping(page);
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeVisible();
  const { state } = await readAfterSave(page, request);
  expect(state.meals[TODAY]?.chickpeaChoices?.[0]?.form).toBe("canned");
  expect(state.pantry.find(batch => batch.name === "canned chickpeas (15 oz)")?.measure).toBe("1 can");
});

test("Garbanzo Bean Stew uses the identified 15 oz can through Shopping, cooking and Undo", async ({ page, request }) => {
  const dinner = createPlannedMeal(TODAY, garbanzoStew);
  const cooked = { id: "loose", name: "cooked garbanzo beans", measure: "1 cup" };
  const unknown = { id: "check-size", name: "canned chickpeas", measure: "1 can" };
  const large = { id: "large", name: "canned chickpeas (29 oz)", measure: "1 can" };
  const pantry = [cooked, unknown, large];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry });
  await page.goto("/");
  await openShopping(page);
  const check = page.getByRole("region", { name: "Check before buying" });
  await expect(check).toContainText("2 cups cooked or 1 can (15 oz)");
  await expect(page.getByRole("checkbox", { name: /Bought .*chickpeas/ })).toHaveCount(0);
  await check.getByRole("button", { name: /^Choose chickpea form for / }).click();
  const dialog = page.getByRole("dialog", { name: "Choose chickpea form" });
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await dialog.getByRole("radio", { name: "Cooked chickpeas · 2 cups" }).check();
  await dialog.getByRole("button", { name: "Save chickpea choice" }).click();
  await expect(page.getByRole("checkbox", { name: "Bought cooked chickpeas 240 ml" })).toBeFocused();

  await button(page, "Back to dinner").click();
  await button(page, "Change chickpea form").click();
  await dialog.getByRole("radio", { name: "Canned chickpeas (15 oz) · 1 can" }).check();
  await dialog.getByRole("button", { name: "Save chickpea choice" }).click();
  await openShopping(page);
  await expect(check.getByRole("checkbox", { name: "Bought canned chickpeas (15 oz) 1 can" })).toBeVisible();
  await expect(check.getByRole("button", { name: /^Identify / })).toHaveCount(1);
  await check.getByRole("button", { name: "Identify canned chickpeas · 1 can in Pantry" }).click();
  const editor = page.getByRole("dialog", { name: "Edit batch canned chickpeas" });
  const identified = { ...unknown, name: "canned chickpeas (15 oz)" };
  await editor.getByLabel("Ingredient name / form", { exact: true }).fill(identified.name);
  await editor.getByRole("button", { name: "Save batch correction" }).click();
  await editor.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeFocused();
  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Garbanzo Bean Stew" });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  await expect(cooking.getByRole("region", { name: "Ingredients for this dinner" })).toContainText("Rinse and drain the canned chickpeas.");
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  expect((await readAfterSave(page, request)).state.pantry).toEqual([cooked, { ...identified, measure: "0 cans" }, large]);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([cooked, identified, large]);
  expect((await saved(request)).state?.meals[TODAY]?.recipe?.ingredients).toEqual(garbanzoStew.ingredients);
});

test("buying one 15 oz can for a half-size Garbanzo Bean Stew records the whole purchase", async ({ page, request }) => {
  const dinner = { ...createPlannedMeal(TODAY, garbanzoStew), servings: 2 };
  await save(request, { ...empty(), meals: { [TODAY]: dinner } });
  await page.goto("/");
  await button(page, "Choose chickpea form").click();
  const dialog = page.getByRole("dialog", { name: "Choose chickpea form" });
  await expect(dialog.getByRole("radio", { name: "Cooked chickpeas · 1 cup" })).toBeVisible();
  await dialog.getByRole("radio", { name: "Canned chickpeas (15 oz) · 0.5 cans" }).check();
  await dialog.getByRole("button", { name: "Save chickpea choice" }).click();
  await openShopping(page);
  await page.getByRole("checkbox", { name: "Bought canned chickpeas (15 oz) 0.5 cans" }).click();
  await expect(page.getByText("1 bought item to review", { exact: true })).toBeVisible();
  await button(page, "Add bought items to pantry").click();
  const purchase = page.getByRole("dialog", { name: "Add bought items to pantry" });
  const amount = purchase.getByRole("textbox", { name: "Amount bought canned chickpeas (15 oz)" });
  await expect(amount).toHaveValue("0.5 cans");
  await amount.fill("1 can");
  await purchase.getByRole("button", { name: "Confirm pantry additions" }).click();
  const { state } = await readAfterSave(page, request);
  expect(state.pantry.map(({ name, measure }) => ({ name, measure })))
    .toEqual([{ name: "canned chickpeas (15 oz)", measure: "1 can" }]);
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeVisible();
});

async function chooseChickpeas(page: Page, form: "Dry" | "Cooked", amount: string) {
  const dialog = page.getByRole("dialog", { name: "Choose chickpea form" });
  await expect(dialog).toContainText("12 hours");
  await dialog.getByRole("radio", { name: `${form} chickpeas · ${amount}` }).check();
  await dialog.getByRole("button", { name: "Save chickpea choice" }).click();
  await expect(dialog).toHaveCount(0);
}

test("two dinners choose chickpea forms separately and cooking uses and restores the chosen batch", async ({ page, request }) => {
  const dinner = createPlannedMeal(TODAY, chickpeaStew);
  const tomorrow = { ...createPlannedMeal(FRIDAY, chickpeaStew), servings: 3 };
  const dry = { id: "dry", name: "dry chickpeas", measure: "100 g" };
  const cooked = { id: "cooked", name: "cooked chickpeas", measure: "250 g" };
  await save(request, { ...empty(), meals: { [TODAY]: dinner, [FRIDAY]: tomorrow }, pantry: [dry, cooked] });
  await page.goto("/");
  await expect(button(page, "Choose chickpea form")).toBeVisible();
  await openShopping(page);
  const check = page.getByRole("region", { name: "Check before buying" });
  await expect(check).toContainText("150 g dry or 500 g cooked");
  await expect(page.getByRole("checkbox", { name: /Bought .*chickpea/i })).toHaveCount(0);
  const trigger = check.getByRole("button", { name: /^Choose chickpea form for / });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await chooseChickpeas(page, "Dry", "150 g");
  const dryShortage = page.getByRole("checkbox", { name: "Bought dry chickpeas 50 g" });
  await expect(dryShortage).toBeFocused();
  await button(page, "Whole week").click();
  await expect(check).toContainText("75 g dry or 250 g cooked");
  await trigger.click();
  await chooseChickpeas(page, "Cooked", "250 g");
  await expect(check).toHaveCount(0);
  await expect(dryShortage).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /Bought cooked chickpeas/ })).toHaveCount(0);
  await button(page, "Back to dinner").click();
  await button(page, "Change chickpea form").click();
  await chooseChickpeas(page, "Cooked", "500 g");
  await openShopping(page);
  await expect(page.getByRole("checkbox", { name: "Bought cooked chickpeas 500 g" })).toBeVisible();
  await expect(dryShortage).toHaveCount(0);
  await button(page, "Back to dinner").click();
  expect((await readAfterSave(page, request)).state.meals[TODAY]?.chickpeaChoices?.[0].form).toBe("cooked");
  await page.reload();
  await button(page, "Change chickpea form").click();
  const reopened = page.getByRole("dialog", { name: "Choose chickpea form" });
  await expect(reopened.getByRole("radio", { name: "Cooked chickpeas · 500 g" })).toBeChecked();
  await expect(reopened.getByRole("button", { name: "Save chickpea choice" })).toBeDisabled();
  await reopened.getByRole("button", { name: "Close", exact: true }).click();
  await expect(button(page, "Change chickpea form")).toBeFocused();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Chickpea Stew" });
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await expect(cooking.getByRole("list", { name: "Pantry deductions" })).toContainText("cooked chickpeas");
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([dry, { ...cooked, measure: "0 g" }]);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([dry, cooked]);
  expect((await saved(request)).state?.meals[TODAY]?.recipe?.ingredients).toEqual(chickpeaStew.ingredients);
});

test("a shopper identifies the actual chickpea batch and can change the form after the shortage clears", async ({ page, request }) => {
  const dinner = createPlannedMeal(TODAY, chickpeaStew);
  const bare = { id: "loose", name: "chickpeas", measure: "300 g" };
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry: [bare] });
  await page.goto("/");
  await button(page, "Choose chickpea form").click();
  await chooseChickpeas(page, "Dry", "150 g");
  await openShopping(page);
  const check = page.getByRole("region", { name: "Check before buying" });
  await expect(check.getByRole("checkbox", { name: "Bought dry chickpeas 150 g" })).toBeVisible();
  await check.getByRole("button", { name: "Identify chickpeas · 300 g in Pantry" }).click();
  const editor = page.getByRole("dialog", { name: "Edit batch chickpeas" });
  await editor.getByLabel("Ingredient name / form", { exact: true }).fill("dry chickpeas");
  await editor.getByRole("button", { name: "Save batch correction" }).click();
  await editor.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeFocused();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([{ ...bare, name: "dry chickpeas" }]);
  await button(page, "Back to dinner").click();
  await button(page, "Change chickpea form").click();
  await chooseChickpeas(page, "Cooked", "500 g");
  await openShopping(page);
  await expect(page.getByRole("checkbox", { name: "Bought cooked chickpeas 500 g" })).toBeVisible();
});

test("a replacement cannot inherit an open chickpea review or an unconfirmed dinner amount", async ({ page, request }) => {
  const dinner = { ...createPlannedMeal(TODAY, chickpeaStew), ingredientOverrides: { "0": "90 g" } };
  const initial = { ...empty(), meals: { [TODAY]: dinner } };
  await save(request, initial);
  await page.goto("/");
  await openShopping(page);
  const trigger = page.getByRole("button", { name: /^Choose chickpea form for / });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Choose chickpea form" });
  await dialog.getByRole("radio", { name: "Dry chickpeas · 150 g" }).check();
  const custom = dialog.getByRole("checkbox", { name: /Use my saved amount of 90 g/ });
  await expect(custom).not.toBeChecked();
  await custom.check();
  const replacement = { ...dinner, id: "new-stew", servings: 3 };
  await save(request, { ...initial, meals: { [TODAY]: replacement } });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByRole("button", { name: "Save chickpea choice" })).toHaveCount(0);
  expect((await saved(request)).state?.meals[TODAY]?.chickpeaChoices).toBeUndefined();
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await trigger.click();
  await chooseChickpeas(page, "Cooked", "250 g");
  await expect(page.getByRole("checkbox", { name: "Bought cooked chickpeas 250 g" })).toBeVisible();
  await expect.poll(async () => (await saved(request)).state?.meals[TODAY]?.chickpeaChoices?.[0].form).toBe("cooked");
  expect((await saved(request)).state?.meals[TODAY]?.ingredientOverrides["0"]).toBe("90 g");
});

test("pantry lemons cover the toast after confirmation and Undo restores the fruit", async ({ page, request }) => {
  const toast = DEMO_RECIPES.find(recipe => recipe.id === "lemon-white-bean-toast")!;
  // Offer the shipped starter in the isolated catalog. All kitchen writes go through the app.
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [toast] } }));
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async () => { throw new Error("Use manual copy"); } },
  }));
  const stock = { id: "lemons", name: "lemons", measure: "2" };
  await save(request, { ...empty(), pantry: [stock] });
  await page.goto("/");
  await navigate(page, "Pantry");
  await button(page, "Use lemons tonight").click();
  await button(page, "Find dinners").click();
  await button(page, "Choose for tonight: Lemon White Bean Toast").click();
  await expect(button(page, "Use your lemons")).toBeVisible();
  await openShopping(page);
  await button(page, "Copy shopping list").click();
  await expect(page.getByRole("textbox", { name: "Shopping list text" })).toHaveValue(/Check your lemons before buying/);
  const trigger = page.getByRole("button", { name: /^Use your lemons for / });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Use your lemons" });
  await expect(dialog).toContainText("2 tbsp");
  await dialog.getByRole("textbox", { name: "How many lemons will you use?" }).fill("1");
  await dialog.getByRole("button", { name: "Confirm fruit count" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".shopping-item input:focus")).toBeVisible();
  await expect(trigger).toHaveCount(0);
  await expect.poll(async () => (await saved(request)).state?.meals[TODAY]?.citrusChoices?.[0]?.count).toBe(1);
  expect((await saved(request)).state!.pantry).toEqual([stock]);
  await button(page, "Copy shopping list").click();
  await expect(page.getByRole("textbox", { name: "Shopping list text" })).not.toHaveValue(/lemon juice/);
  await page.reload();
  await expect(page.getByText("Using 1 lemon for lemon juice.")).toBeVisible();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Lemon White Bean Toast" });
  for (let index = 1; index < toast.instructions.length; index++) await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  const deduct = cooking.getByRole("checkbox", { name: "Deduct pantry amounts" });
  await expect(deduct).not.toBeChecked();
  await deduct.check();
  await expect(cooking.getByRole("list", { name: "Pantry deductions" })).toContainText("lemons");
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry[0].measure).toBe("1");
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([stock]);
});

test("choosing citrus for one dinner covers juice and zest once and leaves the other dinner's purchase", async ({ page, request }) => {
  const template = DEMO_RECIPES.find(recipe => recipe.id === "lemon-white-bean-toast")!;
  const tagine = createPlannedMeal(TODAY, { ...template, id: "prep-review", title: "Tagine preparation",
    ingredients: [{ name: "lemon juice", measure: "2 tbsp" }, { name: "grated lemon zest", measure: "2 tsp" }] });
  const toast = createPlannedMeal(FRIDAY, template);
  const fruit = { id: "fruit", name: "lemons", measure: "1" };
  await save(request, { ...empty(), pantry: [fruit], meals: { [TODAY]: tagine, [FRIDAY]: toast } });
  await page.goto("/");
  await button(page, "Use your lemons").click();
  const dialog = page.getByRole("dialog", { name: "Use your lemons" });
  await expect(dialog).toContainText("2 tbsp");
  await expect(dialog).toContainText("2 tsp");
  await dialog.getByRole("textbox", { name: "How many lemons will you use?" }).fill("1");
  await dialog.getByRole("button", { name: "Confirm fruit count" }).click();
  await expect(page.getByText("Using 1 lemon for lemon juice and grated lemon zest.")).toBeVisible();
  await openShopping(page);
  await expect(page.getByRole("region", { name: "Dinner shopping context" })).toContainText("Tagine preparation");
  await expect(page.getByRole("checkbox", { name: /Bought .*lemon/ })).toHaveCount(0);
  await button(page, "Whole week").click();
  await expect(page.getByRole("checkbox", { name: "Bought lemon juice 30 ml" })).toBeVisible();
  await button(page, "Back to dinner").click();
  await button(page, "Change lemon choice").click();
  await dialog.getByRole("button", { name: "Remove choice" }).click();
  await expect(button(page, "Use your lemons")).toBeFocused();
  const { state } = await readAfterSave(page, request);
  expect(state.meals[TODAY].citrusChoices ?? []).toEqual([]);
  expect(state.pantry).toEqual([fruit]);
});

test("pantry preparation matches carry the original recipe and the correct stock through Shopping and cooking", async ({ page, request }) => {
  const recipe: Recipe = {
    id: "fixture-hot-rice-and-beans", title: "Black Beans over Rice", image: null, category: "Dinner", cuisine: "",
    source: { name: "Test kitchen", url: "https://example.invalid/beans" }, sourceUrl: "https://example.invalid/beans", servings: 2, tags: [],
    ingredients: [{ name: "hot cooked rice", measure: "2 cups" }, { name: "black beans, drained", measure: "1 can" }],
    instructions: ["Drain the beans and warm them. Serve over the hot cooked rice."],
  };
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [recipe] } }));
  const dry = { id: "dry", name: "dry rice", measure: "720 ml" };
  const cooked = { id: "cooked", name: "cooked rice", measure: "720 ml" };
  const canned = { id: "beans", name: "canned black beans", measure: "2 cans" };
  const pantry = [dry, cooked, canned];
  await save(request, { ...empty(), pantry });
  await page.goto("/");
  await navigate(page, "Pantry");
  await button(page, "Use canned black beans tonight").click();
  await button(page, "Find dinners").click();
  await button(page, "Choose for tonight: Black Beans over Rice").click();
  await expect(page.getByRole("region", { name: "Dinner shopping needs" })).toContainText("Known quantities are covered");
  await openShopping(page);
  await expect(page.getByText("No weekly shopping items for this dinner.", { exact: true })).toBeVisible();
  await expect.poll(async () => (await saved(request)).state?.meals[TODAY]?.recipe?.ingredients).toEqual(recipe.ingredients);
  expect((await saved(request)).state!.pantry).toEqual(pantry);

  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Black Beans over Rice" });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  const ingredients = cooking.getByRole("region", { name: "Ingredients for this dinner" });
  for (const { name } of recipe.ingredients) await expect(ingredients.getByText(name, { exact: true })).toBeVisible();
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([
    dry, { ...cooked, measure: "240 ml" }, { ...canned, measure: "1 can" },
  ]);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(pantry);
});

test("Burrito Mix and Lentil Burgers use the matching dry staples through Shopping, cooking and Undo", async ({ page, request }) => {
  const burgers = createPlannedMeal(TODAY, {
    ...DEMO_RECIPES[0], id: "fixture-lentil-burgers", title: "Lentil Burgers", servings: undefined,
    ingredients: [{ name: "dried lentils, picked through", measure: "1½ cups" }],
    instructions: ["Place the cooked lentils into a fine sieve and allow to drain and cool."],
  });
  const burritos = createPlannedMeal(FRIDAY, {
    ...DEMO_RECIPES[0], id: "fixture-burrito-mix", title: "Burrito Mix", servings: undefined,
    ingredients: [{ name: "instant rice", measure: "1 cup" }],
    instructions: ["Mix in black beans, corn, tomatoes, salsa, rice, water, and taco seasoning. Simmer until done."],
  });
  const pantry = [
    { id: "lentil-leftovers", name: "cooked lentils", measure: "480 ml" },
    { id: "regular-rice", name: "dry rice", measure: "480 ml" },
    { id: "rice-leftovers", name: "cooked instant rice", measure: "480 ml" },
    { id: "instant-rice", name: "uncooked instant rice", measure: "120 ml" },
    { id: "loose-lentils", name: "dry lentils", measure: "480 ml" },
  ];
  await save(request, { ...empty(), pantry, meals: { [TODAY]: burgers, [FRIDAY]: burritos } });
  await page.goto("/");
  await openShopping(page);
  await expect(page.getByText("No weekly shopping items for this dinner.", { exact: true })).toBeVisible();
  await button(page, "Whole week").click();
  await expect(page.getByRole("checkbox", { name: "Bought instant rice 120 ml", exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Bought / })).toHaveCount(1);
  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Lentil Burgers" });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  await expect(cooking.getByRole("region", { name: "Ingredients for this dinner" })).toContainText("dried lentils, picked through");
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry)
    .toEqual(pantry.map(batch => batch.id === "loose-lentils" ? { ...batch, measure: "120 ml" } : batch));
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(pantry);
});

test("Asparagus Frittata counts garlic cloves through Pantry, Shopping, cooking and Undo", async ({ page, request }) => {
  const source = { name: "garlic cloves, minced", measure: "2" };
  const dinner = createPlannedMeal(TODAY, { ...DEMO_RECIPES[0], id: "fixture-asparagus-frittata", title: "Asparagus Frittata", servings: 4,
    ingredients: [source], instructions: ["When the oil is hot, add the garlic and sauté until fragrant, about a minute."] });
  const oldBatch = { id: "last-clove", name: "garlic", measure: "1 clove", useBy: TODAY };
  const otherGarlic = [{ id: "bulb", name: "garlic", measure: "1 head" }, { id: "powder", name: "garlic powder", measure: "2 tsp" }];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry: [oldBatch, ...otherGarlic] });
  await page.goto("/");
  await openShopping(page);
  await expect(page.getByRole("checkbox", { name: /^Bought .*garlic.* 1 clove$/i })).toBeVisible();
  await expect(page.getByText(/count the cloves/i).filter({ visible: true }).first()).toBeVisible();

  await navigate(page, "Pantry");
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient" }).fill("3 garlic cloves");
  await button(page, "Add to pantry").click();
  const preview = page.getByRole("dialog", { name: "Review pantry ingredients" });
  await expect(preview.getByRole("textbox", { name: "Amount 1", exact: true })).toHaveValue("3 cloves");
  await preview.getByRole("button", { name: "Confirm new batch" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry.some(batch => batch.measure === "3 cloves")).toBe(true);
  const beforeCooking = (await saved(request)).state!.pantry;
  await navigate(page, "Chef");
  await openShopping(page);
  await expect(page.getByText("No weekly shopping items for this dinner.", { exact: true })).toBeVisible();
  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Asparagus Frittata" });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  const ingredients = cooking.getByRole("region", { name: "Ingredients for this dinner" });
  await expect(ingredients).toContainText("minced");
  await expect(ingredients).toContainText("2 cloves");
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(beforeCooking.map(batch => {
    if (batch.id === oldBatch.id) return { ...batch, measure: "0 cloves" };
    if (batch.measure === "3 cloves") return { ...batch, measure: "2 cloves" };
    return batch;
  }));
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(beforeCooking);
  expect((await saved(request)).state?.meals[TODAY]?.recipe?.ingredients).toEqual([source]);
});

test("Pad Thai uses counted scallions from Pantry and Shopping and restores them on Undo", async ({ page, request }) => {
  const source = { name: "chopped green onions", measure: "4" };
  const dinner = createPlannedMeal(TODAY, { ...DEMO_RECIPES[0], id: "fixture-pad-thai", title: "Pad Thai", servings: undefined,
    ingredients: [source], instructions: ["Add the chopped green onions and bean sprouts, then stir fry for 2 more minutes."] });
  const otherStock = [
    { id: "bunch", name: "scallions", measure: "1 bunch" }, { id: "onion", name: "onion", measure: "4" },
    { id: "herbs", name: "chives", measure: "4" }, { id: "powder", name: "onion powder", measure: "4 tsp" },
  ];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry: otherStock });
  await page.goto("/");
  await navigate(page, "Pantry");
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient" }).fill("3 green onions");
  await button(page, "Add to pantry").click();
  const preview = page.getByRole("dialog", { name: "Review pantry ingredients" });
  await expect(preview.getByRole("textbox", { name: "Amount 1", exact: true })).toHaveValue("3");
  await preview.getByRole("button", { name: "Confirm new batch" }).click();
  await navigate(page, "Chef");
  await openShopping(page);
  await page.getByRole("checkbox", { name: /^Bought .+ 1$/ }).click();
  await button(page, "Add bought items to pantry").click();
  const purchase = page.getByRole("dialog", { name: "Add bought items to pantry" });
  await expect(purchase.getByRole("textbox", { name: /^Amount bought / })).toHaveValue("1");
  await purchase.getByRole("button", { name: "Confirm pantry additions" }).click();
  await expect(page.getByText("No weekly shopping items for this dinner.", { exact: true })).toBeVisible();
  const before = (await readAfterSave(page, request)).state.pantry;
  expect(before).toHaveLength(otherStock.length + 2);

  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Pad Thai" });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  await expect(cooking.getByRole("region", { name: "Ingredients for this dinner" })).toContainText(source.name);
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([
    ...otherStock, ...before.slice(otherStock.length).map(batch => ({ ...batch, measure: "0" })),
  ]);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(before);
  expect((await saved(request)).state?.meals[TODAY]?.recipe?.ingredients).toEqual([source]);
});

test("small pasta shopping uses named short shapes and reviews unspecified pasta", async ({ page, request }) => {
  const recipe = { ...DEMO_RECIPES[0], id: "fixture-small-pasta", title: "Small Pasta Bake", servings: 2,
    ingredients: [{ name: "any small pasta", measure: "350 g" }], instructions: ["Cook the pasta according to the package directions."] };
  const unspecified = { id: "box", name: "pasta", measure: "250 g" };
  const macaroni = { id: "macaroni", name: "macaroni", measure: "125 g" };
  const spaghetti = { id: "spaghetti", name: "spaghetti", measure: "350 g" };
  await save(request, { ...empty(), meals: { [TODAY]: createPlannedMeal(TODAY, recipe) }, pantry: [unspecified, macaroni, spaghetti] });
  await page.goto("/");
  await openShopping(page);
  const check = page.getByRole("region", { name: "Check before buying" });
  await expect(check).toContainText("any small pasta");
  await expect(check).toContainText("225 g");
  await expect(check).toContainText("Check the shape of your pasta");
  await expect(page.getByRole("region", { name: "To buy", exact: true })).toHaveCount(0);

  await navigate(page, "Pantry");
  await button(page, "Details for pasta").click();
  await page.getByRole("dialog", { name: "Details for pasta", exact: true }).getByRole("button", { name: "Edit details" }).click();
  const editor = page.getByRole("dialog", { name: "Edit batch pasta", exact: true });
  await editor.getByLabel("Ingredient name / form", { exact: true }).fill("penne");
  await editor.getByRole("button", { name: "Save batch correction" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([{ ...unspecified, name: "penne" }, macaroni, spaghetti]);
  await page.getByRole("dialog", { name: "Details for penne" }).getByRole("button", { name: "Close", exact: true }).click();
  await navigate(page, "Shopping");
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeVisible();
  await expect(check).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: /^Bought / })).toHaveCount(0);
});

test("open pasta choices use the measured pantry batch for a saved dinner", async ({ page, request }) => {
  const recipe: Recipe = {
    ...DEMO_RECIPES[0], id: "fixture-open-ziti", title: "Baked Ziti", servings: 2,
    ingredients: [{ name: "1 lb (450 g) ziti or other pasta", measure: "" }], instructions: ["Cook the pasta until al dente."],
  };
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [recipe] } }));
  const penne = { id: "dry-box", name: "penne", measure: "350 g" };
  const leftovers = { id: "leftovers", name: "cooked ziti", measure: "400 g" };
  await save(request, { ...empty(), pantry: [penne, leftovers] });
  await page.goto("/");
  await navigate(page, "Pantry");
  await button(page, "Use penne tonight").click();
  await button(page, "Find dinners").click();
  await button(page, "Choose for tonight: Baked Ziti").click();
  await openShopping(page);
  await expect(page.getByRole("checkbox", { name: "Bought ziti or other pasta 100 g", exact: true })).toBeVisible();
  await expect.poll(async () => (await saved(request)).state?.meals[TODAY]?.recipe?.ingredients).toEqual(recipe.ingredients);

  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Baked Ziti", exact: true });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  const ingredients = cooking.getByRole("region", { name: "Ingredients for this dinner" });
  await expect(ingredients).toContainText("ziti or other pasta");
  await expect(ingredients).toContainText("450 g");
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([{ ...penne, measure: "0 g" }, leftovers]);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([penne, leftovers]);
});

test("a source-defined pasta serving uses cups and grams across Shopping, cooking and Undo", async ({ page, request }) => {
  const recipe: Recipe = {
    ...DEMO_RECIPES[0], id: "fixture-pasta-serving", title: "Creamy Mushroom Pasta", servings: 2,
    ingredients: [{ measure: "1", name: "serving uncooked pasta (⅔ cup / 75 g / 2.6 oz) (suggestion: whole wheat linguine)" }],
    instructions: ["Cook the pasta in salted boiling water."],
  };
  const cup = { id: "measuring-cup", name: "whole wheat linguine", measure: "⅓ cup" };
  const box = { id: "weighed-box", name: "dry penne", measure: "20 g" };
  const cooked = { id: "leftover", name: "cooked pasta", measure: "200 g" };
  const pantry = [cup, box, cooked];
  await save(request, { ...empty(), pantry, meals: { [TODAY]: createPlannedMeal(TODAY, recipe) } });
  await page.goto("/");
  await openShopping(page);
  await expect(page.getByRole("checkbox", { name: /^Bought .*pasta.*17\.5 g$/i })).toBeVisible();
  await button(page, "Back to dinner").click();
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Creamy Mushroom Pasta" });
  await cooking.getByText("Ingredients for this dinner", { exact: true }).click();
  const ingredients = cooking.getByRole("region", { name: "Ingredients for this dinner" });
  await expect(ingredients).toContainText("75 g");
  await expect(ingredients).toContainText("⅔ cup");
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  const deductions = cooking.getByRole("list", { name: "Pantry deductions" });
  await expect(deductions).toContainText(cup.name);
  await expect(deductions).toContainText(box.name);
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => {
    const state = (await saved(request)).state;
    return state?.pantry.map(row => [row.id, parseFloat(row.measure)]);
  }).toEqual([[cup.id, 0], [box.id, 0], [cooked.id, 200]]);
  expect((await saved(request)).state!.meals[TODAY].recipe?.ingredients).toEqual(recipe.ingredients);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(pantry);
});

test("shopping for a pantry pick exports the visible weekly totals and returns to cook with the purchased amount", { tag: "@desktop-only" }, async ({ page, request }) => {
  const { salmon } = await dinners(request);
  const stock = { id: "existing-rice", name: "rice", measure: "100 g" };
  const state = { ...empty(), pantry: [stock], meals: { [FRIDAY]: salmon } };
  const salmonKey = shoppingForWeek(state, weekStart(TODAY), TODAY).find(item => item.name === "salmon")!.key;
  await save(request, state);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("Use manual copy"); } } });
    window.print = () => { document.body.dataset.printed = "yes"; };
  });
  let chefRequests = 0;
  page.on("request", req => { if (new URL(req.url()).pathname === "/api/chef") chefRequests++; });
  await page.goto("/");
  await navigate(page, "Pantry");
  await button(page, "Use rice tonight").click();
  await button(page, "Find dinners").click();
  await button(page, "Choose for tonight: Tomato Rice").click();
  const needs = page.getByRole("region", { name: "Dinner shopping needs" });
  await expect(needs).toContainText("rice: 200 g");
  await expect.poll(async () => (await saved(request)).state?.meals[TODAY]?.recipeId).toBe("fixture-tomato-rice");
  const before = await saved(request);
  await openShopping(page);
  await expect(origin(page)).toContainText("Tomato Rice");
  const rice = page.getByRole("checkbox", { name: "Bought rice 300 g", exact: true });
  await expect(rice).toBeVisible();
  await expect(page.locator(".shopping-item").filter({ has: rice })).toContainText(/Shared weekly total.*Oct 23/);
  await expect(page.locator(".shopping-item")).toHaveCount(2);
  await button(page, "Copy shopping list").click();
  const copy = await page.getByRole("textbox", { name: "Shopping list text" }).inputValue();
  expect(copy).toContain("Tomato Rice");
  expect(copy).toContain(TODAY);
  expect(copy).toContain("Weekly totals");
  expect(copy).toContain("rice: 300 g");
  expect(copy).toContain("tomato: 2");
  expect(copy).not.toContain("- salmon:");
  await button(page, "Print").click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");
  await page.emulateMedia({ media: "print" });
  const printed = page.getByRole("region", { name: "Printable shopping list", exact: true });
  await expect(printed).toBeVisible();
  expect(await printed.innerText()).toBe(copy);
  await page.emulateMedia({ media: "screen" });
  expect(await saved(request)).toEqual(before);

  await rice.click();
  await button(page, "Whole week").click();
  await page.locator(".bought-items > summary").click();
  await expect(rice).toBeChecked();
  await page.getByRole("checkbox", { name: "Bought salmon 200 g" }).click();
  await expect(page.getByText("2 bought items to review", { exact: true })).toBeVisible();
  await button(page, "For this dinner").click();
  const checked = await readAfterSave(page, request);
  expect(Object.values(checked.state.shoppingChecked).filter(Boolean)).toHaveLength(2);
  expect(checked.state.pantry).toEqual([stock]);
  await expect(button(page, "Uncheck all")).toHaveCount(0);
  await button(page, "Copy shopping list").click();
  const unchecked = await page.getByRole("textbox", { name: "Shopping list text" }).inputValue();
  expect(unchecked).toContain("tomato: 2");
  expect(unchecked).not.toContain("- rice:");
  await button(page, "Back to dinner").click();
  await expect(needs).toContainText("rice: 200 g");
  await openShopping(page);

  const preview = page.getByRole("dialog", { name: "Add bought items to pantry" });
  await expect(page.getByText("1 bought item to review", { exact: true })).toBeVisible();
  await button(page, "Add bought items to pantry").click();
  const amount = preview.getByRole("textbox", { name: "Amount bought rice", exact: true });
  const weeklyReference = preview.locator(".purchase-list-amount");
  await expect(weeklyReference).toHaveText(/^On weekly list\s*300 g$/);
  await expect(amount).toHaveValue("300 g");
  await expect(preview.getByRole("textbox", { name: "Amount bought salmon" })).toHaveCount(0);
  await amount.fill("150 g");
  await expect(weeklyReference).toHaveText(/^On weekly list\s*300 g$/);
  await preview.getByRole("button", { name: "Cancel" }).click();
  expect(await saved(request)).toEqual(checked);
  await button(page, "Add bought items to pantry").click();
  await expect(amount).toHaveValue("300 g");
  await amount.fill("150 g");

  // Lose the first acknowledgement after the server actually committed it.
  const purchaseIds: string[] = [];
  await page.route("**/api/kitchen/commands", async route => {
    const command = route.request().postDataJSON();
    if (command.type !== "RecordPurchase") return route.continue();
    purchaseIds.push(command.commandId);
    if (purchaseIds.length !== 1) return route.continue();
    const receipt = await route.fetch();
    expect(receipt.ok()).toBeTruthy();
    await route.abort("failed");
  });
  await button(page, "Confirm pantry additions").click();
  const confirmation = page.getByText("Added 150 g of rice to Pantry.", { exact: true });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toBeFocused();
  await expect(button(page, "For this dinner")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Add bought items to pantry")).toHaveCount(0);
  await button(page, "Retry save").click();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  expect(purchaseIds).toHaveLength(2);
  expect(purchaseIds[1]).toBe(purchaseIds[0]);
  const after = await saved(request);
  expect(after.state!.shoppingPurchases).toHaveLength(1);
  expect(after.state!.shoppingPurchases![0].items).toHaveLength(1);
  expect(after.state!.pantry).toEqual([stock, expect.objectContaining({ name: "rice", measure: "150 g" })]);
  expect(after.state!.shoppingChecked[salmonKey]).toBe(true);
  await expect(page.locator(".purchase-history")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Bought rice 150 g" })).toBeVisible();
  await button(page, "Whole week").click();
  await expect(page.getByText("1 bought item to review", { exact: true })).toBeVisible();
  await page.locator(".bought-items > summary").click();
  await expect(page.getByRole("checkbox", { name: "Bought salmon 200 g" })).toBeChecked();
  await expect(button(page, "Uncheck all")).toBeVisible();
  await page.locator(".purchase-history > summary").click();
  await expect(button(page, "Undo pantry additions")).toBeVisible();
  await button(page, "Back to dinner").click();
  await expect(needs).toContainText("rice: 150 g");
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice" });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await expect(cooking.getByRole("checkbox", { name: "Deduct pantry amounts" })).not.toBeChecked();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.meals[TODAY].status).toBe("cooked");
  const finished = await saved(request);
  expect(finished.state!.meals[FRIDAY]).toEqual(salmon);
  expect(finished.state!.pantry).toEqual(after.state!.pantry);
  expect(chefRequests).toBe(0);
  await button(page, "Weekly shopping").click();
  await expect(origin(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Shopping", exact: true })).toBeVisible();
});

test("an open dinner purchase cannot add a checked ingredient reassigned to another dinner", async ({ page, request }) => {
  const { rice, salmon } = await dinners(request);
  const state = { ...empty(), meals: { [TODAY]: rice, [FRIDAY]: salmon } };
  const shared = shoppingForWeek(state, weekStart(TODAY), TODAY).find(item => item.name === "rice")!;
  expect(shared.mealDates.sort()).toEqual([TODAY, FRIDAY]);
  state.shoppingChecked[shared.key] = true;
  await save(request, state);
  await page.goto("/");
  await openShopping(page);
  await button(page, "Add bought items to pantry").click();
  const preview = page.getByRole("dialog", { name: "Add bought items to pantry", exact: true });
  const amount = preview.getByRole("textbox", { name: "Amount bought rice", exact: true });
  await amount.fill("150 g");

  // Another household member changes Thursday's rice to zero and puts the full amount on Friday.
  const other = { ...state, meals: {
    [TODAY]: { ...rice, ingredientOverrides: { "0": "0 g" } },
    [FRIDAY]: { ...salmon, ingredientOverrides: { "1": "400 g" } },
  } };
  expect(shoppingForWeek(other, weekStart(TODAY), TODAY).find(item => item.key === shared.key)?.mealDates).toEqual([FRIDAY]);
  await save(request, other);
  const changed = await saved(request);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("1 bought item to review", { exact: true })).toHaveCount(0);
  await preview.getByRole("button", { name: "Confirm pantry additions", exact: true }).click();
  await expect(preview.getByRole("alert")).toContainText("Shopping for this dinner changed");
  await expect(amount).toHaveValue("150 g");
  await preview.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(button(page, "For this dinner")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Add bought items to pantry")).toHaveCount(0);
  await button(page, "Whole week").click();
  await expect(page.getByText("1 bought item to review", { exact: true })).toBeVisible();
  expect(await saved(request)).toEqual(changed);
});

test("shopping review keeps duplicate recipe lines and a shared weekly row tied to the chosen dinner", { tag: "@desktop-only" }, async ({ page, request }) => {
  const { rice, salmon } = await dinners(request);
  const dinner = createPlannedMeal(TODAY, { ...rice.recipe!, ingredients: [
    { name: "rice", measure: "10 g" }, { name: "rice", measure: "to taste" },
    { name: "onion", measure: "1" }, { name: "rice", measure: "TO TASTE" },
  ] });
  const otherDinner = createPlannedMeal(FRIDAY, { ...salmon.recipe!, ingredients: [{ name: "rice", measure: "to taste" }] });
  await save(request, { ...empty(), meals: { [TODAY]: dinner, [FRIDAY]: otherDinner } });
  await page.goto("/"); await navigate(page, "Shopping");
  const review = page.getByRole("dialog", { name: "Review rice", exact: true });
  const friday = button(page, "Review rice for Fri, Oct 23");
  await friday.click();
  await expect(review).toContainText(otherDinner.title);
  await expect(review.getByRole("textbox")).toHaveCount(1);
  await review.getByRole("button", { name: "Back to shopping" }).click();
  await expect(friday).toBeFocused();

  await button(page, "Review rice for Thu, Oct 22").click();
  await expect(review).toContainText(dinner.title);
  const lines = review.getByRole("textbox");
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toHaveAccessibleName(/Amount for this dinner.*rice.*line 2/i);
  await expect(lines.nth(1)).toHaveAccessibleName(/Amount for this dinner.*rice.*line 4/i);
  await expect(review).toContainText("TO TASTE");
  await lines.first().fill("80 g");
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toHaveValue("80 g");
  await lines.nth(1).fill("20 g");
  await review.getByRole("button", { name: "Back to shopping" }).click();
  await expect(page.getByRole("checkbox", { name: "Bought rice 110 g", exact: true })).toBeFocused();
  await expect(friday).toBeVisible();
  await expect(button(page, "Review rice for Thu, Oct 22")).toHaveCount(0);
  const { state } = await readAfterSave(page, request);
  expect(state.meals[TODAY].ingredientOverrides).toEqual({ "1": "80 g", "3": "20 g" });
  expect(state.meals[FRIDAY]).toEqual(otherDinner);
});

test("shopping review returns to the next row or heading when the adjusted food is covered", async ({ page, request }) => {
  const { rice } = await dinners(request);
  const dinner = createPlannedMeal(TODAY, { ...rice.recipe!, ingredients: [
    { name: "rice", measure: "to taste" }, { name: "salt", measure: "to taste" },
  ] });
  const pantry = [{ id: "rice", name: "rice", measure: "50 g" }, { id: "salt", name: "salt", measure: "50 g" }];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry });
  await page.goto("/"); await navigate(page, "Shopping");
  for (const name of ["rice", "salt"]) {
    await button(page, `Review ${name} for Thu, Oct 22`).click();
    const review = page.getByRole("dialog", { name: `Review ${name}`, exact: true });
    await review.getByRole("textbox").fill("40 g");
    await review.getByRole("button", { name: "Back to shopping" }).click();
    await expect(button(page, `Review ${name} for Thu, Oct 22`)).toHaveCount(0);
    if (name === "rice") await expect(page.getByRole("checkbox", { name: /Bought salt/ })).toBeFocused();
  }
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeFocused();
  await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
  const { state } = await readAfterSave(page, request);
  expect(state.meals[TODAY].ingredientOverrides).toEqual({ "0": "40 g", "1": "40 g" });
  expect(state.pantry).toEqual(pantry);
});

test("shopping review returns to the list heading when only collapsed bought rows remain", async ({ page, request }) => {
  const { rice } = await dinners(request);
  const dinner = createPlannedMeal(TODAY, { ...rice.recipe!, ingredients: [
    { name: "rice", measure: "to taste" }, { name: "onion", measure: "1" },
  ] });
  const pantry = [{ id: "rice", name: "rice", measure: "50 g" }];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry });
  await page.goto("/"); await navigate(page, "Shopping");
  await page.getByRole("checkbox", { name: "Bought onion 1", exact: true }).click();
  const bought = page.locator(".bought-items");
  await expect(bought.locator(":scope > summary")).toHaveText("Bought (1)");
  await expect(bought).not.toHaveAttribute("open", "");
  await button(page, "Review rice for Thu, Oct 22").click();
  const review = page.getByRole("dialog", { name: "Review rice", exact: true });
  await review.getByRole("textbox").fill("40 g");
  await review.getByRole("button", { name: "Back to shopping" }).click();
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeFocused();
  await expect(bought).not.toHaveAttribute("open", "");
  const { state } = await readAfterSave(page, request);
  expect(state.meals[TODAY].ingredientOverrides).toEqual({ "0": "40 g" });
  expect(state.pantry).toEqual(pantry);
});

test("shopping review shows why a pantry amount or preparation cannot cover the recipe", async ({ page, request }) => {
  const { rice } = await dinners(request);
  const dinner = createPlannedMeal(TODAY, { ...rice.recipe!, ingredients: [
    { name: "cooked rice", measure: "200 g" }, { name: "tomato", measure: "2" },
  ] });
  const pantry = [{ id: "dry-rice", name: "uncooked rice", measure: "500 g" }, { id: "tomato-stock", name: "tomato", measure: "100 g" }];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry });
  await page.goto("/"); await openShopping(page);
  const before = await saved(request);
  for (const [ingredient, explanation] of [["cooked rice", /Cooked and uncooked amounts are kept separate/i], ["tomato", /cannot be compared/i]] as const) {
    const trigger = button(page, `Review ${ingredient} for Thu, Oct 22`);
    await trigger.click();
    const review = page.getByRole("dialog", { name: `Review ${ingredient}`, exact: true });
    await expect(review.getByText(explanation).first()).toBeVisible();
    await review.getByRole("button", { name: "Back to shopping" }).click();
    await expect(trigger).toBeFocused();
  }
  expect(await saved(request)).toEqual(before);
});

for (const change of ["replaced", "removed", "locked", "cooked"] as const) {
  test(`shopping review prevents edits after its original dinner is ${change}`, async ({ page, request }) => {
    const { rice } = await dinners(request);
    const dinner = createPlannedMeal(TODAY, { ...rice.recipe!, ingredients: [{ name: "rice", measure: "to taste" }] });
    const state: KitchenState = { ...empty(), meals: { [TODAY]: dinner } };
    await save(request, state);
    await page.goto("/");
    if (change === "replaced" || change === "cooked") await openShopping(page);
    else await navigate(page, "Shopping");
    await button(page, "Review rice for Thu, Oct 22").click();
    const review = page.getByRole("dialog", { name: "Review rice", exact: true });
    await expect(review.getByRole("textbox")).toBeEditable();
    if (change === "replaced") state.meals[TODAY] = { ...dinner, id: "replacement-with-same-recipe" };
    if (change === "removed") delete state.meals[TODAY];
    if (change === "locked") state.meals[TODAY] = { ...dinner, locked: true };
    if (change === "cooked") state.meals[TODAY] = { ...dinner, status: "cooked", completion: { id: "finished", at: "2026-10-22T10:00:00.000Z", deductions: [] } };
    await save(request, state);
    const external = await saved(request);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(review.locator("input:enabled")).toHaveCount(0);
    await expect(review).toContainText(/changed|replaced|removed|locked|cooked|unavailable|no longer/i);
    await review.getByRole("button", { name: "Back to shopping" }).click();
    expect(await saved(request)).toEqual(external);
  });
}

test("entering shopping from a scrolled dinner focuses the meal and shows both scopes and the first item", async ({ page, request }, info) => {
  const { rice, salmon } = await dinners(request);
  const recipe = { ...rice.recipe!, title: "Tomato Rice with Peppers and Chickpeas", ingredients: [
    ...rice.recipe!.ingredients,
    ...Array.from({ length: 12 }, (_, index) => ({ name: `Test ingredient ${index + 1}`, measure: "20 g" })),
  ] };
  await save(request, { ...empty(), meals: { [TODAY]: createPlannedMeal(TODAY, recipe), [FRIDAY]: salmon } });
  const mobile = info.project.name === "mobile";
  const widths = mobile ? [320, 390] : [1440];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : mobile ? 844 : 900 });
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Chosen dinner" })).toBeVisible();
    const inputs = mobile ? ["click", "tap", "keyboard"] : ["click", "keyboard"];
    for (const input of inputs) {
      await page.emulateMedia({ colorScheme: input === "keyboard" ? "dark" : "light" });
      // A remembered position from the whole list must not hide the next dinner heading.
      await navigate(page, "Shopping");
      await expect(page.getByRole("region", { name: "To buy" })).toBeVisible();
      await expect(button(page, "Back to dinner")).toHaveCount(0);
      await page.clock.runFor(100);
      await page.evaluate(() => window.scrollTo({ top: 450, behavior: "instant" }));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
      await navigate(page, "Chef");
      await expect(page.getByRole("region", { name: "Chosen dinner" })).toBeVisible();
      await page.clock.runFor(100);
      const entry = button(page, "Shop for this dinner");
      if (input === "keyboard") {
        await page.getByRole("region", { name: "Chosen dinner" }).getByRole("heading", { name: recipe.title }).focus();
        await page.keyboard.press("Tab");
        await expect(entry).toBeFocused();
      } else {
        await entry.scrollIntoViewIfNeeded();
      }
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      if (input === "keyboard") await page.keyboard.press("Enter");
      else if (input === "tap") await entry.tap();
      else await entry.click();
      // Measure after the transition without focusing, clicking or scrolling a destination control.
      const context = origin(page);
      await expect(context.getByRole("heading", { name: recipe.title })).toBeFocused();
      await page.clock.runFor(700);
      const bounds = await context.evaluate(section => {
        const title = section.querySelector("h2")!.getBoundingClientRect();
        const scope = section.querySelector('[role="group"]')!.getBoundingClientRect();
        const firstItem = document.querySelector('[aria-label="To buy"] label')!.getBoundingClientRect();
        const nav = document.querySelector(".mobile-nav")!.getBoundingClientRect();
        return { scrollY, titleTop: title.top, scopeBottom: scope.bottom,
          itemTop: firstItem.top, itemHeight: firstItem.height, itemBottom: firstItem.bottom,
          width: document.documentElement.scrollWidth, usableBottom: nav.height ? nav.top : innerHeight };
      });
      expect(bounds.scrollY).toBe(0);
      expect(bounds.titleTop).toBeGreaterThanOrEqual(0);
      expect(bounds.scopeBottom).toBeLessThanOrEqual(bounds.usableBottom);
      expect(bounds.itemTop).toBeGreaterThanOrEqual(bounds.scopeBottom);
      expect(bounds.itemHeight).toBeGreaterThanOrEqual(44);
      expect(bounds.itemBottom).toBeLessThanOrEqual(bounds.usableBottom);
      expect(bounds.width).toBe(width);
      await expect(button(page, "For this dinner")).toHaveAttribute("aria-pressed", "true");
      await info.attach(`shopping-${width}-${input}-bounds`, { body: JSON.stringify(bounds), contentType: "application/json" });
      if (input === "click") await page.screenshot({ path: info.outputPath(`shopping-arrival-${width}.png`), animations: "disabled" });
      await button(page, "Whole week").focus();
      await page.keyboard.press("Space");
      await expect(button(page, "Whole week")).toHaveAttribute("aria-pressed", "true");
      await expect(button(page, "Whole week")).toBeFocused();
      await button(page, "Back to dinner").click();
      await expect(page.getByRole("region", { name: "Chosen dinner" }).getByRole("heading", { name: recipe.title })).toBeFocused();
    }
  }
});

test("future dinner and weekly scope survive browser history while direct Shopping starts with the whole week", async ({ page, request }) => {
  const { rice, salmon } = await dinners(request, NEXT_TUESDAY, "2026-10-28");
  await save(request, { ...empty(), meals: { [rice.date]: rice, [salmon.date]: salmon } });
  const before = await saved(request);
  const writes: string[] = [];
  page.on("request", req => { if (isKitchenWrite(req)) writes.push(req.url()); });
  await page.goto("/");
  await page.locator("details.dinner-context > summary").click();
  await page.getByLabel("Dinner day", { exact: true }).fill(rice.date);
  await openShopping(page);
  await expect(origin(page)).toContainText("Oct 27");
  await expect(page.getByRole("checkbox", { name: "Bought salmon 200 g" })).toHaveCount(0);
  await button(page, "Whole week").click();
  await expect(page.getByRole("checkbox", { name: "Bought salmon 200 g" })).toBeVisible();
  await page.goBack();
  await expect(button(page, "For this dinner")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("checkbox", { name: "Bought salmon 200 g" })).toHaveCount(0);
  await page.goForward();
  await expect(button(page, "Whole week")).toHaveAttribute("aria-pressed", "true");
  await expect(origin(page)).toContainText("Oct 27");
  await navigate(page, "Plan");
  await button(page, "This week").click();
  await navigate(page, "Shopping");
  await expect(origin(page)).toHaveCount(0);
  await expect(button(page, "Back to dinner")).toHaveCount(0);
  await expect(page.getByText(/Week of Mon, Oct 19/)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Weekly plan", exact: true })).toBeVisible();
  await page.goBack();
  await expect(button(page, "Whole week")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Week of Mon, Oct 26/)).toBeVisible();
  await button(page, "Back to dinner").click();
  await expect(page.getByRole("region", { name: "Chosen dinner" })).toContainText("Tomato Rice");
  await expect(page.getByRole("region", { name: "Chosen dinner" })).toContainText("Oct 27");
  expect(await saved(request)).toEqual(before);
  expect(writes).toEqual([]);
});

for (const change of ["replaced", "removed", "cooked"] as const) {
  test(`an empty dinner list falls back to the same week when the dinner is ${change}`, async ({ page, request }) => {
    const { rice, salmon } = await dinners(request, NEXT_TUESDAY, "2026-10-28");
    const state: KitchenState = { ...empty(), meals: { [rice.date]: rice, [salmon.date]: salmon }, pantry: [
      { id: "rice", name: "rice", measure: "400 g" }, { id: "tomatoes", name: "tomato", measure: "2" },
    ] };
    await save(request, state);
    await page.goto("/");
    await page.locator("details.dinner-context > summary").click();
    await page.getByLabel("Dinner day", { exact: true }).fill(rice.date);
    await openShopping(page);
    await expect(page.getByText("No weekly shopping items for this dinner.", { exact: true })).toBeVisible();
    await expect(button(page, "Copy shopping list")).toBeDisabled();
    await expect(button(page, "Print")).toBeDisabled();
    await expect(button(page, "Add bought items to pantry")).toHaveCount(0);
    if (change === "replaced") state.meals[rice.date] = { ...rice, id: "replacement-with-same-recipe" };
    if (change === "removed") delete state.meals[rice.date];
    if (change === "cooked") state.meals[rice.date] = { ...rice, status: "cooked",
      completion: { id: "completed-elsewhere", at: "2026-10-22T08:00:00.000Z", deductions: [] } };
    await save(request, state);
    const external = await saved(request);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(origin(page)).toHaveCount(0);
    await expect(button(page, "Back to dinner")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "Bought salmon 200 g" })).toBeVisible();
    await expect(page.getByText(/Week of Mon, Oct 26/)).toBeVisible();
    expect(await saved(request)).toEqual(external);
  });
}

test("a shopping entry saved before dinner filters opens the household's current week", async ({ page, request }) => {
  const { rice } = await dinners(request, NEXT_TUESDAY);
  await save(request, { ...empty(), meals: { [rice.date]: rice } });
  await page.goto("/");
  await page.locator("details.dinner-context > summary").click();
  await page.getByLabel("Dinner day", { exact: true }).fill(rice.date);
  await openShopping(page);
  await page.evaluate(() => {
    const state = history.state;
    const entry = { ...state.ragChefNavigation };
    delete entry.week;
    delete entry.shoppingDinner;
    history.replaceState({ ...state, ragChefNavigation: entry }, "");
  });
  await navigate(page, "Pantry");
  await page.goBack();
  await expect(page.getByText(/Week of Mon, Oct 19/)).toBeVisible();
  await expect(origin(page)).toHaveCount(0);
  await expect(button(page, "Back to dinner")).toHaveCount(0);
});

test("a Parmesan pantry pick buys only the shortfall and restores both batches on Undo", async ({ page, request }) => {
  const pasta = DEMO_RECIPES.find(recipe => recipe.id === "everyday-garlic-tomato-pasta")!;
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [pasta] } }));
  await save(request, empty());
  await page.goto("/");
  await navigate(page, "Pantry");
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient" }).fill("15 g Parmesan\n1 bell pepper\n150 g canned tuna, drained");
  await button(page, "Add to pantry").click();
  const preview = page.getByRole("dialog", { name: "Review pantry ingredients" });
  await preview.getByRole("button", { name: "Confirm ingredients" }).click();
  await button(page, "Use parmesan tonight").click();
  await button(page, "Find dinners").click();
  await button(page, "Choose for tonight: Garlic Tomato Pasta").click();
  await expect(page.getByRole("region", { name: "Dinner shopping needs" })).toContainText("Parmesan cheese: 15 g");
  await openShopping(page);
  await page.getByRole("checkbox", { name: "Bought Parmesan cheese 15 g", exact: true }).click();
  await expect(button(page, "Undo checking Parmesan cheese")).toBeVisible();
  await button(page, "Add bought items to pantry").click();
  const purchase = page.getByRole("dialog", { name: "Add bought items to pantry" });
  await expect(purchase.getByRole("textbox", { name: "Amount bought Parmesan cheese" })).toHaveValue("15 g");
  await expect.poll(async () => (await saved(request)).state?.pantry.length).toBe(3);
  await purchase.getByRole("button", { name: "Confirm pantry additions" }).click();
  const before = (await readAfterSave(page, request)).state.pantry;
  expect(before).toHaveLength(4);
  expect(before[0].location).toBe("fridge");
  expect(before.map(({ name, measure }) => [name, measure])).toEqual([
    ["parmesan", "15 g"], ["bell pepper", "1"], ["canned tuna, drained", "150 g"], ["Parmesan cheese", "15 g"],
  ]);
  await button(page, "Back to dinner").click();
  await expect(page.getByRole("region", { name: "Dinner shopping needs" })).not.toContainText("Parmesan cheese");
  await button(page, "Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: "Cooking Garlic Tomato Pasta" });
  for (let i = 1; i < pasta.instructions.length; i++) await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  await cooking.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual([
    { ...before[0], measure: "0 g" }, before[1], before[2], { ...before[3], measure: "0 g" },
  ]);
  await button(page, "Undo cooked").click();
  await expect.poll(async () => (await saved(request)).state?.pantry).toEqual(before);
  expect((await saved(request)).state!.meals[TODAY].recipe?.ingredients).toEqual(pasta.ingredients);
});
