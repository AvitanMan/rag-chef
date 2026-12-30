import { chefRetryAlert } from "./app-alerts";
import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import type { KitchenState, PlannedMeal } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { householdDate } from "../../../app/lib/private-storage";
import { eggplantReviewFixture } from "./metadata-helpers";
import { openPantryAdd, showPantryBatches } from "./pantry-helpers";
import { readAfterSave } from "./pending-kitchen-outbox";

async function discussFirstRecipe(page: Page) {
  await page.locator(".recipe-card").first().getByRole("button", { name: /^View / }).click();
  await page.getByRole("button", { name: "Ask Chef about this recipe", exact: true }).click();
}

async function restartDiscovery(page: Page) {
  const change = page.getByRole("region", { name: "Chosen dinner", exact: true }).getByRole("button", { name: "Change dinner", exact: true });
  if (await change.isVisible()) await change.click();
  else await page.getByRole("button", { name: "New dinner search", exact: true }).click();
}

const TODAY = "2026-10-25";
const empty = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true });
async function read(request: APIRequestContext) { return (await request.get("/api/kitchen")).json(); }
async function save(request: APIRequestContext, state: KitchenState) {
  const current = await read(request);
  expect((await request.put("/api/kitchen", { data: { revision: current.revision, state } })).ok()).toBeTruthy();
}
async function navigate(page: Page, name: string) {
  const controls = name === "Settings" ? page : page.getByRole("navigation", { name: "Main navigation" });
  await controls.getByRole("button", { name: new RegExp(`^${name}(?:,|$)`) }).click();
  if (name === "Pantry") await showPantryBatches(page);
}
async function recipe(request: APIRequestContext): Promise<Recipe> {
  return (await (await request.get("/api/recipes/catalog")).json()).recipes.find((r: Recipe) => r.id === "fixture-tomato-rice");
}
function meal(source: Recipe): PlannedMeal {
  return { id: "sunday-dinner", date: TODAY, recipeId: source.id, recipe: source, title: source.title, baseServings: 2, servings: 2, batches: 1, status: "planned", locked: false, ingredientOverrides: {} };
}
test.beforeEach(async ({ page, request }) => {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00+03:00") });
  await save(request, empty());
});

test("invalid pantry drafts do not block valid edits and correction saves", async ({ page, request }) => {
  await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "100 g" }, { id: "beans", name: "beans", measure: "400 g" }] });
  await page.goto("/"); await navigate(page, "Pantry");
  const rice = page.getByRole("textbox", { name: "Available rice", exact: true });
  await rice.fill("-2 g");
  await expect(rice).toHaveAttribute("aria-invalid", "true");
  const riceError = page.locator("#pantry-row-rice").getByRole("alert");
  await expect(riceError).toContainText("Not saved: Amount");
  const beans = page.getByRole("textbox", { name: "Available beans", exact: true });
  await beans.fill("500 g");
  expect((await read(request)).state.pantry.map((r: { measure: string }) => r.measure)).toEqual(["100 g", "400 g"]);
  await beans.press("Tab");
  await expect.poll(async () => (await read(request)).state.pantry.map((r: { measure: string }) => r.measure)).toEqual(["100 g", "500 g"]);
  await rice.fill("1/0 cup"); await expect(rice).toHaveAttribute("aria-invalid", "true");
  await rice.fill("300 g");
  expect((await read(request)).state.pantry[0].measure).toBe("100 g");
  await rice.press("Enter");
  await expect.poll(async () => (await read(request)).state.pantry[0].measure).toBe("300 g");
  await expect(rice).toHaveAttribute("aria-invalid", "false");
  await expect(riceError).toHaveCount(0);
  await page.reload(); await navigate(page, "Pantry");
  await expect(rice).toHaveValue("300 g");
});

test("servings allow clear and retype while invalid bounds and overrides stay unsaved", async ({ page, request }) => {
  const dinner = meal(await recipe(request));
  await save(request, { ...empty(), meals: { [TODAY]: dinner } });
  await page.goto("/");
  await navigate(page, "Plan");
  const servings = page.getByRole("spinbutton", { name: "Servings Sun, Oct 25", exact: true });
  await servings.fill(""); await expect(servings).toHaveValue("");
  await servings.fill("101"); await expect(servings).toHaveAttribute("aria-invalid", "true");
  expect((await read(request)).state.meals[TODAY].servings).toBe(2);
  await servings.fill("4");
  await page.getByRole("button", { name: "Save portions" }).click();
  await expect.poll(async () => (await read(request)).state.meals[TODAY].servings).toBe(4);
  await page.locator("#amounts-2026-10-25 > summary").click();
  const override = page.getByRole("textbox", { name: "rice amount Sun, Oct 25", exact: true });
  await override.fill("-5 g");
  // A read started before the second save can return the four-serving revision late.
  const [response] = await Promise.all([
    page.waitForResponse(response => {
      const write = response.request();
      if (write.method() !== "POST" || new URL(write.url()).pathname !== "/api/kitchen/commands") return false;
      const command = write.postDataJSON();
      return command.type === "ChangeDinnerAmounts" && command.date === TODAY
        && command.expectedMealId === dinner.id && command.patch.servings === 6;
    }, { timeout: 5_000 }),
    servings.fill("6").then(() => page.getByRole("button", { name: "Save portions" }).click()),
  ]);
  expect(response.ok()).toBeTruthy();
  const receipt = await response.json();
  expect(receipt.applied).toBe(true);
  expect(receipt.document.state.meals[TODAY].servings).toBe(6);
  const saved = (await read(request)).state.meals[TODAY];
  expect(saved.servings).toBe(6);
  expect(saved.ingredientOverrides).toEqual({});
  await expect(servings).toHaveValue("6");
  await expect(override).toHaveAttribute("aria-invalid", "true");
  await override.press("Escape"); await expect(override).toHaveValue("");
});

test("Chef servings keep an editable draft while saved quantities change only after valid input", async ({ page, request }) => {
  const source = await recipe(request);
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toBeVisible();
  await page.locator(".dinner-context > summary").click();
  const portions = page.getByRole("spinbutton", { name: "Chef portions", exact: true });
  await portions.fill(""); await expect(portions).toHaveValue("");
  expect((await read(request)).state.meals[TODAY].servings).toBe(2);
  for (const invalid of ["0", "101", "1.5"]) {
    await portions.fill(invalid);
    await expect(portions).toHaveAttribute("aria-invalid", "true");
    expect((await read(request)).state.meals[TODAY].servings).toBe(2);
  }
  await portions.fill("6");
  await expect(portions).toHaveAttribute("aria-invalid", "false");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].servings).toBe(6);
  await page.reload();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toBeVisible();
  await page.locator(".dinner-context > summary").click();
  await expect(portions).toHaveValue("6");
});

test("switching dinners drops invalid portion drafts and protects locked and cooked amounts", async ({ page, request }) => {
  const tonight = meal(await recipe(request));
  const locked = { ...tonight, id: "locked-monday", date: "2026-10-26", locked: true };
  const cooked: PlannedMeal = {
    ...tonight, id: "cooked-saturday", date: "2026-10-24", status: "cooked", servings: 3,
    completion: { id: "saturday-done", at: "2026-10-24T17:00:00.000Z", deductions: [] },
  };
  await save(request, { ...empty(), meals: { [TODAY]: tonight, [locked.date]: locked, [cooked.date]: cooked } });
  const before = await read(request);
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toBeVisible();
  await page.locator(".dinner-context > summary").click();
  const portions = page.getByRole("spinbutton", { name: "Chef portions", exact: true });
  const day = page.getByLabel("Dinner day", { exact: true });
  await portions.fill("101");
  await expect(portions).toHaveAttribute("aria-invalid", "true");

  // Both dinners serve two. Switching meals must reset the draft even when the amount is unchanged.
  await day.fill(locked.date);
  await expect(portions).toHaveValue("2");
  await expect(portions).toHaveAttribute("aria-invalid", "false");
  await expect(portions).toBeDisabled();
  await day.fill(cooked.date);
  await expect(portions).toHaveValue("3");
  await expect(portions).toBeDisabled();
  await day.fill(TODAY);
  await expect(portions).toBeEnabled();
  await expect(portions).toHaveValue("2");
  expect(await read(request)).toEqual(before);
});

test("a recipe with no serving yield explains batches only while discussing that recipe", async ({ page, request }) => {
  const before = await read(request);
  await page.goto("/");
  await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes" }).fill("Garden Soup");
  await discussFirstRecipe(page);
  const summary = page.locator(".dinner-context > summary");
  await summary.click();
  const note = page.getByText("Yield unknown. Use recipe batches in dinner amounts.", { exact: true });
  await expect(note).toBeVisible();
  const portions = page.getByRole("spinbutton", { name: "Chef portions", exact: true });
  await portions.fill("4");
  await portions.fill("");
  await expect(portions).toHaveAttribute("aria-invalid", "false");
  await expect(summary).toContainText("source quantities");
  await restartDiscovery(page);
  await expect(note).toHaveCount(0);
  await expect(summary).toBeVisible();
  await expect(portions).toBeHidden();
  expect(await read(request)).toEqual(before);
});

test("fractional dinner batches stay valid and editable across Plan and both Chef amount fields", { tag: "@desktop-only" }, async ({ page, request }) => {
  const source = await recipe(request);
  delete source.servings;
  const dinner = { ...meal(source), baseServings: null, servings: null, batches: 1 };
  await save(request, { ...empty(), meals: { [TODAY]: dinner } });
  await page.goto("/"); await navigate(page, "Plan");
  await page.getByRole("spinbutton", { name: "Batches Sun, Oct 25", exact: true }).fill("0.5");
  await page.getByRole("button", { name: "Save portions" }).click();
  await expect.poll(async () => (await read(request)).state.meals[TODAY].batches).toBe(0.5);
  await navigate(page, "Chef");
  await page.getByRole("region", { name: "Chosen dinner", exact: true }).getByText("Adjust amounts", { exact: true }).click();
  const dinnerAmount = page.getByRole("spinbutton", { name: "Dinner portions", exact: true });
  await expect(dinnerAmount).toHaveValue("0.5");
  await expect(dinnerAmount).toHaveAttribute("aria-invalid", "false");
  await page.locator(".dinner-context > summary").click();
  const portions = page.getByRole("spinbutton", { name: "Chef portions", exact: true });
  await portions.fill(""); await expect(portions).toHaveValue("");
  await portions.fill("0.75");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].batches).toBe(0.75);
  await expect(dinnerAmount).toHaveValue("0.75");
  for (const invalid of ["0.1", "20.25"]) {
    await portions.fill(invalid); await expect(portions).toHaveAttribute("aria-invalid", "true");
    expect((await read(request)).state.meals[TODAY].batches).toBe(0.75);
  }
  await portions.press("Escape"); await expect(portions).toHaveValue("0.75");
  await dinnerAmount.fill("0.25");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].batches).toBe(0.25);
  await navigate(page, "Plan");
  await expect(page.getByRole("spinbutton", { name: "Batches Sun, Oct 25", exact: true })).toHaveValue("0.25");
});

test("yield unit changes preserve dinner quantities in Shopping", { tag: "@desktop-only" }, async ({ page, request }) => {
  const source = await recipe(request);
  delete source.servings;
  source.ingredients = [{ name: "rice", measure: "200 g" }, { name: "tomato", measure: "2" }, { name: "salt", measure: "to taste" }];
  const dinner = { ...meal(source), baseServings: null, servings: null, batches: 0.5, ingredientOverrides: { "1": "3" } };
  await save(request, { ...empty(), meals: { [TODAY]: dinner } });
  await page.goto("/");
  await navigate(page, "Shopping");
  await page.getByRole("button", { name: "Review salt for Sun, Oct 25", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Review salt", exact: true });
  await editor.getByText("All dinner amounts", { exact: true }).click();
  const rice = editor.getByRole("textbox", { name: "rice amount Sun, Oct 25", exact: true });
  const original = editor.getByRole("spinbutton", { name: "Original servings Sun, Oct 25", exact: true });
  await expect(rice).toHaveAttribute("placeholder", "100 g");
  await original.fill("4");
  await expect.poll(async () => (await read(request)).state.meals[TODAY]).toMatchObject({ baseServings: 4, servings: 2, batches: 0.5, ingredientOverrides: { "1": "3" } });
  await expect(rice).toHaveAttribute("placeholder", "100 g");
  await original.fill("8");
  await expect.poll(async () => (await read(request)).state.meals[TODAY]).toMatchObject({ baseServings: 8, servings: 4, batches: 0.5 });
  await expect(rice).toHaveAttribute("placeholder", "100 g");
  await original.fill("");
  await expect.poll(async () => (await read(request)).state.meals[TODAY]).toMatchObject({ baseServings: null, servings: null, batches: 0.5, ingredientOverrides: { "1": "3" } });
  await expect(rice).toHaveAttribute("placeholder", "100 g");
  await editor.getByRole("button", { name: "Back to shopping", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Bought tomato 3", exact: true })).toBeVisible();
  expect((await read(request)).state.meals[TODAY].recipe).toEqual(source);
});

test("typing a yield keeps focus and saves 100 servings for the quarter-batch dinner", { tag: "@desktop-only" }, async ({ page, request }) => {
  const source = await recipe(request);
  delete source.servings;
  const quarterBatch = { ...meal(source), baseServings: null, servings: null, batches: 0.25 };
  await save(request, { ...empty(), meals: { [TODAY]: quarterBatch } });
  await page.goto("/");
  const dinner = page.getByRole("region", { name: "Chosen dinner", exact: true });
  await dinner.getByText("Adjust amounts", { exact: true }).click();
  const original = dinner.getByRole("spinbutton", { name: "Original servings Sun, Oct 25", exact: true });
  const portions = dinner.getByRole("spinbutton", { name: "Dinner portions", exact: true });
  await original.fill("401");
  await expect(original).toHaveAttribute("aria-invalid", "true");
  const alert = dinner.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("1–100 whole servings");
  expect((await read(request)).state.meals[TODAY]).toMatchObject(quarterBatch);

  await portions.fill("0.5");
  await expect(original).toHaveValue("");
  await expect(original).toHaveAttribute("aria-invalid", "false");
  await portions.fill("0.25");
  await original.pressSequentially("400");
  expect((await readAfterSave(page, request)).state.meals[TODAY]).toMatchObject({
    id: quarterBatch.id, baseServings: 400, servings: 100, batches: 0.25,
  });
  await expect(original).toBeFocused();
  await expect(original).toHaveValue("400");
  await expect(portions).toHaveValue("100");
  await expect(portions).toHaveAttribute("aria-invalid", "false");
});

test("a mobile recipe can be closed directly after scrolling to its source directions", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/"); await navigate(page, "Recipes");
  const trigger = page.getByRole("button", { name: "View Tomato Rice", exact: true });
  await trigger.focus(); await trigger.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Tomato Rice", exact: true });
  await drawer.getByRole("heading", { name: "Source directions", exact: true }).scrollIntoViewIfNeeded();
  expect(await drawer.locator(".recipe-drawer").evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  const close = drawer.getByRole("button", { name: "Close recipe", exact: true });
  await expect.poll(() => close.evaluate(element => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return box.top >= 0 && box.bottom <= innerHeight && Boolean(hit && element.contains(hit));
  })).toBe(true);
  const box = (await close.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("keyboard focus stays above mobile navigation and removal recovery", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const pantry = ["rice", "beans", "milk"].map(name => ({ id: name, name, measure: "100 g" }));
  await save(request, { ...empty(), pantry });
  await page.goto("/");
  await navigate(page, "Pantry");
  for (const item of pantry) {
    await page.getByRole("button", { name: `Remove ${item.name}`, exact: true }).click();
  }
  await navigate(page, "Settings");
  const recovery = page.getByRole("region", { name: "Recently removed", exact: true });
  const expectClearance = async (overlay: Locator) => {
    await expect.poll(() => overlay.evaluate(element => {
      const padding = parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
      return Math.round(element.getBoundingClientRect().top - (window.innerHeight - padding));
    })).toBe(12);
  };
  await expectClearance(recovery);
  const collapsedHeight = await recovery.evaluate(element => element.getBoundingClientRect().height);
  await recovery.getByText("Earlier removals (2)").click();
  await expect.poll(() => recovery.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(collapsedHeight);
  await expectClearance(recovery);
  const allergies = page.getByRole("textbox", { name: "Allergies", exact: true });
  await expect(allergies).toBeEnabled();
  await allergies.focus();
  await expect(allergies).toBeFocused();
  for (let index = 0; index < 12; index++) {
    await page.keyboard.press("Tab");
    await expect.poll(() => page.evaluate(() => {
      const target = document.activeElement as HTMLElement;
      const box = target.getBoundingClientRect();
      const nav = document.querySelector(".mobile-nav")?.getBoundingClientRect();
      const recovery = document.querySelector(".removal-recovery")?.getBoundingClientRect();
      if (!nav?.height || !recovery?.height || recovery.top >= nav.top) return false;
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return box.top >= 0 && box.bottom <= recovery.top && Boolean(hit && target.contains(hit));
    })).toBe(true);
  }
  for (let remaining = pantry.length; remaining > 0; remaining--) {
    await recovery.getByRole("button", { name: "Dismiss latest removal", exact: true }).click();
  }
  await expect(recovery).toHaveCount(0);
  await expectClearance(page.getByRole("navigation", { name: "Main navigation" }));
});

test("chip editing and removal handle pointer, Escape and keyboard focus without merging values", async ({ page }) => {
  await page.goto("/"); await navigate(page, "Settings");
  const input = page.getByRole("textbox", { name: "Allergies", exact: true });
  await expect(input).toBeEditable();
  await input.pressSequentially("milk,");
  await expect(input).toBeFocused();
  await expect(page.getByRole("button", { name: "Edit allergies milk", exact: true })).toBeVisible();
  await input.pressSequentially("peanut"); await input.press("Enter");
  await page.getByRole("button", { name: "Edit allergies milk", exact: true }).click();
  await input.fill("soy");
  await page.getByRole("button", { name: "Remove allergies milk", exact: true }).click();
  await expect(page.getByRole("list", { name: "Saved allergies", exact: true })).not.toContainText("soy");
  await expect(page.getByRole("button", { name: "Edit allergies peanut", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit allergies peanut", exact: true }).click();
  await input.fill("almond"); await input.press("Escape");
  await page.getByRole("button", { name: "Edit allergies peanut", exact: true }).click();
  await input.fill(",");
  await expect(page.getByRole("button", { name: "Edit allergies peanut", exact: true })).toBeVisible();
  await input.fill("egg"); await input.press("Tab");
  await page.getByLabel("Diet", { exact: false }).focus();
  await expect(page.getByRole("button", { name: "Edit allergies egg", exact: true })).toBeVisible();
  const remove = page.getByRole("button", { name: "Remove allergies peanut", exact: true });
  await remove.focus(); await remove.press("Enter");
  await expect(page.getByRole("button", { name: "Edit allergies peanut", exact: true })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Settings chip Edit and Remove show their full keyboard outline in ${theme} mode`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await navigate(page, "Settings");
    const input = page.getByRole("textbox", { name: "Allergies", exact: true });
    await input.fill("peanuts");
    await input.press("Enter");
    for (const action of ["Edit", "Remove"]) {
      await page.keyboard.press("Tab");
      const button = page.getByRole("button", { name: `${action} allergies peanuts`, exact: true });
      await expect(button).toBeFocused();
      const ring = await button.evaluate(el => {
        const style = getComputedStyle(el);
        const width = parseFloat(style.outlineWidth);
        const extent = width + parseFloat(style.outlineOffset);
        const box = el.getBoundingClientRect();
        const chip = el.closest("li")!;
        const clip = chip.getBoundingClientRect();
        const clipped = getComputedStyle(chip).overflow !== "visible" &&
          (box.left - extent < clip.left || box.right + extent > clip.right ||
           box.top - extent < clip.top || box.bottom + extent > clip.bottom);
        return { visible: el.matches(":focus-visible"), style: style.outlineStyle, width, clipped };
      });
      expect(ring.visible).toBe(true);
      expect(ring.style).toBe("solid");
      expect(ring.width).toBeGreaterThanOrEqual(2);
      expect(ring.clipped).toBe(false);
      if (theme === "dark") {
        await page.locator(".ingredient-field").filter({ has: input })
          .screenshot({ path: info.outputPath(`settings-chip-${action.toLowerCase()}.png`) });
      }
    }
  });
}

test("Recipes choose tonight directly and share an explicit future date with Chef", async ({ page, request }) => {
  await page.goto("/"); await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: "Choose for tonight: Tomato Rice", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toContainText("Tomato Rice");
  await expect.poll(async () => (await read(request)).state.meals[TODAY]?.recipeId).toBe("fixture-tomato-rice");
  await navigate(page, "Recipes");
  const portions = page.getByRole("spinbutton", { name: "Chef portions", exact: true });
  await expect(portions).toHaveValue("");
  await portions.fill("4");
  await expect(page.locator(".dinner-context > summary")).toContainText("4 servings");
  await page.getByLabel("Dinner day", { exact: true }).fill("2026-10-30");
  await expect(portions).toHaveValue("");
  await expect(page.locator(".dinner-context > summary")).toContainText("source quantities");
  await page.getByRole("button", { name: "Choose for Friday: Tomato Rice", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toContainText("Fri, Oct 30");
  await expect.poll(async () => Object.keys((await read(request)).state.meals)).toEqual([TODAY, "2026-10-30"]);
  const { meals } = (await read(request)).state;
  expect(meals[TODAY].servings).toBe(2);
  expect(meals["2026-10-30"].servings).toBe(2);
});

test("choosing an occupied day requires confirmation and cancelling keeps its dinner", async ({ page, request }) => {
  const source = await recipe(request);
  await save(request, { ...empty(), meals: { [TODAY]: meal(source) } });
  await page.goto("/"); await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes", exact: true }).fill("Cheese Pasta");
  await page.getByRole("button", { name: "Choose for tonight: Cheese Pasta", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Replace dinner", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Keep current dinner", exact: true }).click();
  expect((await read(request)).state.meals[TODAY]).toEqual(meal(source));
});

test("earlier removals can be dismissed or undone independently of the latest removal", async ({ page, request }) => {
  const pantry = ["rice", "beans", "milk"].map(name => ({ id: name, name, measure: "100 g" }));
  await save(request, { ...empty(), pantry });
  await page.goto("/");
  await navigate(page, "Pantry");
  for (const item of pantry) {
    await page.getByRole("button", { name: `Remove ${item.name}`, exact: true }).click();
  }
  const recovery = page.getByRole("region", { name: "Recently removed" });
  await recovery.getByText("Earlier removals (2)").click();
  await recovery.getByRole("button", { name: "Dismiss Removed rice.", exact: true }).click();
  await expect(recovery.getByText("Earlier removals (1)")).toBeVisible();
  await recovery.locator("details").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(recovery).toContainText("Removed milk.");
  await expect(recovery.locator("details")).toHaveCount(0);
  await recovery.getByRole("button", { name: "Dismiss latest removal" }).click();
  await expect(recovery).toHaveCount(0);
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  expect((await read(request)).state.pantry).toEqual([pantry[1]]);
});

test("long pantry removal keeps the user's place, visible Undo and later edits", async ({ page, request }) => {
  const pantry = Array.from({ length: 30 }, (_, i) => ({ id: `item-${i}`, name: `ingredient ${i}`, measure: "100 g" }));
  await save(request, { ...empty(), pantry });
  await page.goto("/"); await navigate(page, "Pantry");
  const remove = page.getByRole("button", { name: "Remove ingredient 25", exact: true });
  await remove.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await remove.click();
  const recovery = page.getByRole("region", { name: "Recently removed", exact: true });
  // The recovery control appears without taking the user away from this row.
  await expect(async () => {
    const box = await recovery.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0); expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  }).toPass();
  expect(Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThanOrEqual(2);
  await page.getByRole("textbox", { name: "Available ingredient 1", exact: true }).fill("200 g");
  await recovery.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Available ingredient 25", exact: true })).toHaveValue("100 g");
  const { state } = await readAfterSave(page, request);
  expect(state.pantry.find(item => item.id === "item-1")?.measure).toBe("200 g");
  expect(state.pantry.find(item => item.id === "item-25")).toEqual(pantry[25]);
});

test("Today is immediately actionable and saving reveals and focuses the new dinner", async ({ page }) => {
  await page.goto("/");
  await navigate(page, "Plan");
  const today = page.getByRole("region", { name: "Today’s dinner", exact: true });
  const week = page.getByRole("region", { name: "Plan week", exact: true });
  const actions = page.getByRole("region", { name: "Plan actions", exact: true });
  await expect(week).toContainText("0 of 7 dinners planned.");
  expect((await today.boundingBox())!.y).toBeLessThan((await week.boundingBox())!.y);
  expect((await week.boundingBox())!.y).toBeLessThan((await actions.boundingBox())!.y);
  const box = await today.boundingBox();
  expect(box!.y + box!.height).toBeLessThan(page.viewportSize()!.height);
  await today.getByRole("button", { name: "Choose tonight’s dinner", exact: true }).click();
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/, exact: true }).click();
  await page.getByRole("button", { name: "Choose for tonight: Tomato Rice", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true }).getByRole("heading", { name: "Tomato Rice", exact: true })).toBeFocused();
  const saved = await page.locator(".chosen-dinner").boundingBox();
  // scrollIntoView can round a fractional layout position to a device pixel.
  expect(saved!.y).toBeGreaterThanOrEqual(-1); expect(saved!.y).toBeLessThan(page.viewportSize()!.height);
});

for (const count of [1, 50]) {
  test(`${count}-row import keeps actions visible, including while editing the last row`, async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".save-indicator")).toHaveText("Saved");
    await navigate(page, "Pantry");
    await openPantryAdd(page);
    const input = page.getByRole("textbox", { name: "New pantry ingredient", exact: true });
    const text = Array.from({ length: count }, (_, i) => `ingredient ${i}: 100 g`).join("\n");
    await input.fill(text); await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Review pantry ingredients", exact: true });
    const confirm = dialog.getByRole("button", { name: "Confirm ingredients", exact: true });
    let box = await confirm.boundingBox();
    expect(box!.y).toBeGreaterThan(0); expect(box!.y + box!.height).toBeLessThan(page.viewportSize()!.height);
    const last = dialog.getByRole("textbox", { name: `Amount ${count}`, exact: true });
    await last.fill("200 g");
    box = await confirm.boundingBox();
    expect(box!.y + box!.height).toBeLessThan(page.viewportSize()!.height);
    const lastBox = await last.boundingBox(); expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(box!.y);
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue(text);
    await expect(page.getByRole("button", { name: "Add to pantry", exact: true })).toBeFocused();
  });
}

test("reviewed mains lead instant picks and API failure keeps safe picks with retry", async ({ page, request }) => {
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const metadataByRecipeId = Object.fromEntries(catalog.recipes.map((r: Recipe) => [r.id, { ...catalog.metadataByRecipeId[r.id], coreDinner: r.id === "fixture-vegan-beans", dinnerRole: r.id === "fixture-vegan-beans" ? "main" : "side", diets: {}, equipment: [], totalMinutes: null, provenance: {} }]));
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { ...catalog, metadataByRecipeId } }));
  await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "200 g" }, { id: "tomato", name: "tomato", measure: "2" }] });
  await page.goto("/"); await navigate(page, "Recipes");
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  await expect(page.locator(".recipe-card").first()).toContainText("Garlic Beans");
  let reads = 0;
  await page.route("**/api/chef", route => ++reads === 1 ? route.fulfill({ status: 503, json: { error: { message: "Temporary test outage" } } }) : route.continue());
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/, exact: true }).click();
  const outage = chefRetryAlert(page, "Retry Chef");
  await expect(outage).toContainText("Temporary test outage");
  await expect(page.locator(".recipe-card")).toHaveCount(3);
  await outage.getByRole("button", { name: "Retry Chef", exact: true }).click();
  await expect(page.locator(".chef-error")).toHaveCount(0);
  await expect(page.locator(".recipe-card")).toHaveCount(1);
  await expect(page.locator(".recipe-card")).toContainText("Tomato Rice");
  reads = 0;
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("dairy-free dinner without peanut");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/, exact: true }).click();
  await expect(outage).toContainText("Temporary test outage");
  await expect(page.locator(".recipe-card")).not.toHaveCount(0);
  for (const title of ["Cheese Pasta", "Peanut Noodles"]) await expect(page.locator(".recipe-card").filter({ hasText: title })).toHaveCount(0);
});

test("preferences come first and theme follows the system until a manual choice is saved", async ({ page }, info) => {
  const errors: string[] = []; page.on("pageerror", error => errors.push(error.message));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "Dark mode", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click(); await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await navigate(page, "Settings");
  const allergies = await page.getByRole("textbox", { name: "Allergies", exact: true }).boundingBox();
  expect(allergies!.y + allergies!.height).toBeLessThan(page.viewportSize()!.height);
  const backup = await page.getByRole("heading", { name: "Kitchen backup", exact: true }).boundingBox();
  expect(backup!.y).toBeGreaterThan(allergies!.y);
  await page.screenshot({ path: info.outputPath("settings-dark.png"), fullPage: true });
  const sources = page.locator(".settings-sources");
  await expect(sources.locator(".source-list")).toBeHidden();
  await sources.getByText("Where recipes come from", { exact: true }).click();
  await expect(sources.locator(".source-list")).toContainText("Original test fixtures");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: "View Tomato Rice", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Tomato Rice", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("recipe-dark.png") });
  expect(errors).toEqual([]);
});

for (const change of ["provider", "model"] as const) {
  test(`AI settings ignore a delayed result after changing the ${change}`, async ({ page }) => {
    await page.goto("/");
    await navigate(page, "Settings");
    const ollama = page.getByRole("button", { name: /^Ollama/ });
    const openai = page.getByRole("button", { name: /^OpenAI/ });
    await expect(ollama).toHaveAttribute("aria-pressed", "true");
    const model = page.getByRole("textbox", { name: "Model", exact: true });
    const original = await model.inputValue();
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    const oldRequest = (url: URL) => url.pathname === "/api/health" && url.searchParams.get("provider") === "ollama" && url.searchParams.get("model") === original;
    await page.route("**/api/health?*", async route => {
      const old = oldRequest(new URL(route.request().url()));
      if (old) await delayed;
      const message = old ? "Old connection" : "Selected connection";
      await route.fulfill({ json: { message, capabilities: { generation: { ready: true, message: message + " details" } } } });
    });
    const check = page.getByRole("button", { name: "Test connection", exact: true });
    const status = page.locator(".connection-row").getByRole("status");
    const requestStarted = page.waitForRequest(request => oldRequest(new URL(request.url())));
    await check.click();
    await requestStarted;
    try {
      if (change === "provider") {
        await openai.focus();
        await openai.press("Enter");
        await expect(openai).toHaveAttribute("aria-pressed", "true");
        await expect(ollama).toHaveAttribute("aria-pressed", "false");
      } else await model.fill(original + "-other");
      await expect(status).toHaveText("Not tested");
      await check.click();
      await expect(status).toHaveText("Selected connection");
      const oldResponse = page.waitForResponse(response => oldRequest(new URL(response.url())));
      release();
      await (await oldResponse).finished();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(status).toHaveText("Selected connection");
      await expect(page.getByRole("list", { name: "Chef capabilities" })).toHaveText("Selected connection details");
    } finally { release(); }
  });
}

test("AI settings keep the latest connection details across navigation and a late failed check", async ({ page }) => {
  await page.goto("/");
  await navigate(page, "Settings");
  const check = page.getByRole("button", { name: "Test connection", exact: true });
  const status = page.locator(".connection-row").getByRole("status");
  const details = page.getByRole("list", { name: "Chef capabilities" });
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let checks = 0;
  await page.route("**/api/health?*", async route => {
    if (++checks === 1) {
      await delayed;
      return route.fulfill({ status: 502, contentType: "text/plain", body: "Bad Gateway" });
    }
    return route.fulfill({ status: 503, json: {
      message: "Partially connected",
      capabilities: {
        verification: { ready: false, message: "Verification unavailable" },
        generation: { ready: true, message: "Generation ready" },
        embeddings: { ready: true, message: "Embeddings ready" },
      },
    } });
  });
  const started = page.waitForRequest("**/api/health?*");
  await check.click();
  await started;
  try {
    await expect(status).toHaveText("Checking…");
    await check.click();
    await expect(status).toHaveText("Partially connected");
    await navigate(page, "Chef");
    const oldResponse = page.waitForResponse("**/api/health?*");
    release();
    await (await oldResponse).finished();
    await navigate(page, "Settings");
    await page.getByRole("button", { name: /^Ollama/ }).click();
    await expect(status).toHaveText("Partially connected");
    await expect(details.getByRole("listitem")).toHaveText(["Generation ready", "Embeddings ready", "Verification unavailable"]);
    await page.getByRole("button", { name: /^OpenAI/ }).click();
    await expect(status).toHaveText("Not tested");
    await expect(details).toHaveCount(0);
  } finally { release(); }
});

test("AI settings send the selected model and show provider and network errors", async ({ page }) => {
  await page.goto("/");
  await navigate(page, "Settings");
  await page.getByRole("button", { name: /^OpenAI/ }).click();
  const model = "custom/model + tools&more";
  await page.getByRole("textbox", { name: "Model", exact: true }).fill(model);
  const check = page.getByRole("button", { name: "Test connection", exact: true });
  const status = page.locator(".connection-row").getByRole("status");
  await page.route("**/api/health?*", route => route.fulfill({ status: 400, json: { error: { message: "Unknown model" } } }));
  const request = page.waitForRequest("**/api/health?*");
  await check.click();
  const { searchParams } = new URL((await request).url());
  expect(searchParams.get("provider")).toBe("openai");
  expect(searchParams.get("model")).toBe(model);
  await expect(status).toHaveText("Unknown model");
  await page.route("**/api/health?*", route => route.abort());
  await check.click();
  await expect(status).toHaveText("Could not reach the provider");
});

test("theme toggle remains usable when preference storage cannot be written", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException("Unavailable", "QuotaExceededError"); }; });
  await page.goto("/");
  await page.getByRole("button", { name: "Dark mode", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("removal recovery stays available across navigation without covering the Chef action", async ({ page, request }) => {
  await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "500 g" }] });
  await page.goto("/"); await navigate(page, "Pantry");
  await page.getByRole("button", { name: "Remove rice", exact: true }).click();
  await navigate(page, "Chef");
  const input = page.getByRole("textbox", { name: "Dinner request", exact: true });
  await input.fill("Tomato Rice");
  const submit = page.getByRole("button", { name: "Find my dinner", exact: true });
  await submit.scrollIntoViewIfNeeded();
  expect(await submit.evaluate(el => { const box = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); })).toBe(true);
  const recovery = page.getByRole("region", { name: "Recently removed", exact: true });
  await recovery.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(input).toHaveValue("Tomato Rice");
  expect((await readAfterSave(page, request)).state.pantry).toEqual([{ id: "rice", name: "rice", measure: "500 g" }]);
});

test("pantry date controls show a full date with a separate readable label at all widths", async ({ page, request }) => {
  await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "500 g", useBy: "2026-10-30" }] });
  await page.goto("/"); await navigate(page, "Pantry");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const date = page.getByRole("textbox", { name: "Use by rice", exact: true });
    await expect(date).toHaveValue("2026-10-30");
    const box = await date.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(190);
    expect(await date.evaluate(el => {
      const label = el.closest("label")!;
      const range = document.createRange(); range.selectNode(label.firstChild!);
      return range.getBoundingClientRect().bottom <= el.getBoundingClientRect().top;
    })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("automatic filling prefers reviewed mains and the wider collection is an explicit choice", async ({ page, request }) => {
  await page.clock.setSystemTime(new Date());
  const today = householdDate("Asia/Jerusalem");
  const { entry, metadata, restore } = await eggplantReviewFixture(request);
  try {
    const applied = await request.post("/api/admin/recipes/metadata", { data: { entries: [
      { recipeId: entry.recipeId, reviewed: true, metadata: { ...metadata, coreDinner: true, dinnerRole: "main" } },
    ] } });
    expect(applied.ok()).toBeTruthy();
    await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "500 g" }] });
    await page.goto("/"); await navigate(page, "Plan");
    await page.locator(".fill-options > summary").click();
    const preference = page.getByRole("checkbox", { name: "Prefer reviewed mains", exact: true });
    await expect(preference).toBeChecked();
    await page.getByRole("button", { name: "Fill empty days", exact: true }).click();
    await page.getByRole("dialog", { name: "Review dinners" }).getByRole("button", { name: "Apply dinners" }).click();
    await expect.poll(async () => (await read(request)).state.meals[today]?.recipeId).toBe("fixture-eggplant");
    await expect(page.locator(`#dinner-${today}`)).toContainText("Reviewed main.");
    await page.getByRole("region", { name: "Plan actions", exact: true }).getByText("More", { exact: true }).click();
    await page.getByRole("button", { name: "Clear unlocked", exact: true }).click();
    await page.getByRole("button", { name: "Remove unlocked meals", exact: true }).click();
    await preference.uncheck();
    await page.getByRole("button", { name: "Fill empty days", exact: true }).click();
    await page.getByRole("dialog", { name: "Review dinners" }).getByRole("button", { name: "Apply dinners" }).click();
    await expect.poll(async () => (await read(request)).state.meals[today]?.recipeId).toMatch(/fixture-(tomato-rice|fish-bowl)/);
  } finally {
    await restore();
  }
});

test("Chef puts choices in view with one composer and applies refinements in one submission", async ({ page, request }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Dinner request", exact: true });
  await input.fill("Find a dinner with rice and tomato");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/, exact: true }).click();
  const first = page.locator(".recipe-card").first();
  await expect(first).toContainText("Tomato Rice");
  await expect(page.getByRole("region", { name: "Chef answer", exact: true })).toBeFocused();
  expect(await page.locator(".chef-search textarea").count()).toBe(1);
  const box = await first.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeLessThan(page.viewportSize()!.height - 100);
  await expect(page.locator(".grounding-disclosure")).not.toHaveAttribute("open");
  await expect(first.getByRole("link", { name: /Source:/ })).toBeVisible();
  await expect(first.locator(".card-source-excerpt")).toContainText("200 g rice");
  const before = await read(request);
  await input.fill("without rice");
  const outgoing = page.waitForRequest(r => r.url().endsWith("/api/chef") && r.method() === "POST");
  const response = page.waitForResponse(r => r.url().endsWith("/api/chef") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
  expect((await outgoing).postDataJSON()).toMatchObject({ query: "Find a dinner with rice and tomato", refinements: ["without rice"] });
  expect((await response).ok()).toBeTruthy();
  await expect(page.getByRole("button", { name: "Remove refinement without rice", exact: true })).toBeVisible();
  await expect(page.locator(".recipe-card").filter({ hasText: "Tomato Rice" })).toHaveCount(0);
  const refreshed = page.waitForResponse(r => r.url().endsWith("/api/chef"));
  await page.getByRole("button", { name: "Remove refinement without rice", exact: true }).click();
  expect((await refreshed).ok()).toBeTruthy();
  await expect(page.locator(".recipe-card").first()).toContainText("Tomato Rice");
  await input.fill("Why rinse the rice?");
  const question = page.waitForRequest(r => r.url().endsWith("/api/chef") && r.method() === "POST");
  const answered = page.waitForResponse(r => r.url().endsWith("/api/chef"));
  await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
  expect((await question).postDataJSON()).toMatchObject({ query: "Why rinse the rice?", refinements: [] });
  expect((await answered).ok()).toBeTruthy();
  expect(await read(request)).toEqual(before);
});

test("choosing from Plan has a correct return path and a single featured dinner", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Browse recipes", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Back to/ })).toHaveCount(0);
  await navigate(page, "Plan");
  await page.getByRole("button", { name: "Choose dinner Sun, Oct 25", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to plan", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back to plan", exact: true }).click();
  await expect(page.getByRole("article", { name: "Sun, Oct 25", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Choose dinner Sun, Oct 25", exact: true }).click();
  await page.getByRole("button", { name: "Choose for tonight: Beef Stew", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chosen dinner", exact: true })).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Next steps for dinner", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cook dinner", exact: true })).toBeVisible();
});

test("bought ingredients reach pantry once through a reviewed preview, with safe undo", async ({ page, request }) => {
  const source = await recipe(request);
  await save(request, { ...empty(), pantry: [{ id: "rice", name: "rice", measure: "100 g" }, { id: "cooked", name: "cooked rice", measure: "500 g" }, { id: "tomato", name: "tomato", measure: "2" }], meals: { [TODAY]: meal(source) } });
  await page.goto("/"); await navigate(page, "Shopping");
  const before = (await read(request)).state;
  const checkbox = page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true });
  // The row moves into the collapsed Bought section when checked.
  await checkbox.click();
  await expect(page.getByRole("button", { name: "Add bought items to pantry", exact: true })).toBeVisible();
  expect((await read(request)).state.pantry).toEqual(before.pantry);
  await page.getByRole("button", { name: "Add bought items to pantry", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Add bought items to pantry", exact: true });
  await expect(preview.getByText(/Cooked and uncooked amounts are kept separate/)).toBeVisible();
  const amount = preview.getByRole("textbox", { name: "Amount bought rice", exact: true });
  await amount.fill("");
  await expect(preview.getByText(/Unknown or note-only amounts/)).toBeVisible();
  await expect(preview.getByRole("button", { name: "Confirm pantry additions", exact: true })).toBeEnabled();
  await amount.fill("-1 g");
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(preview.getByRole("button", { name: "Confirm pantry additions", exact: true })).toBeDisabled();
  await amount.fill("100 g");
  await preview.getByRole("button", { name: "Confirm pantry additions", exact: true }).click();
  const { state: added } = await readAfterSave(page, request);
  expect(added.pantry).toHaveLength(4);
  expect(added.pantry.find(p => p.id === "rice")!.measure).toBe("100 g");
  expect(added.pantry.find(p => p.id === "cooked")!.measure).toBe("500 g");
  expect(added.shoppingPurchases).toHaveLength(1);
  await page.reload(); await navigate(page, "Shopping");
  await expect(page.locator(".purchase-history > summary")).toHaveText("Pantry additions (1)");
  await expect(page.getByRole("button", { name: "Add bought items to pantry", exact: true })).toHaveCount(0);
  await page.locator(".purchase-history > summary").click();
  await page.getByRole("button", { name: "Undo pantry additions", exact: true }).click();
  await expect.poll(async () => (await read(request)).state.pantry).toEqual(before.pantry);
  await expect(page.getByRole("button", { name: "Add bought items to pantry", exact: true })).toBeVisible();
});

test("shopping amount review focuses the selected ingredient and returns to its updated shortage", async ({ page, request }) => {
  const source = { ...await recipe(request), ingredients: [
    { name: "tomato", measure: "2" }, { name: "onion", measure: "1" }, { name: "rice", measure: "to taste" },
  ] };
  const dinner = { ...meal(source), ingredientOverrides: { "0": "3" } };
  const pantry = [{ id: "rice-stock", name: "rice", measure: "50 g" }];
  await save(request, { ...empty(), meals: { [TODAY]: dinner }, pantry });
  await page.goto("/");
  await page.getByRole("button", { name: "Shop for this dinner", exact: true }).click();
  const trigger = page.getByRole("button", { name: "Review rice for Sun, Oct 25", exact: true });
  await trigger.focus(); await trigger.press("Enter");
  const review = page.getByRole("dialog", { name: "Review rice", exact: true });
  const heading = review.getByRole("heading", { name: "Review rice", exact: true });
  const amount = review.getByRole("textbox", { name: "Amount for this dinner, rice", exact: true });
  await expect(heading).toBeFocused();
  await expect(review).toContainText(source.title);
  await expect(review).toContainText("to taste");
  await expect(review.getByRole("textbox")).toHaveCount(1);
  await heading.press("Tab");
  await expect(amount).toBeFocused();
  await amount.fill("200 g");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].ingredientOverrides).toEqual({ "0": "3", "2": "200 g" });
  await amount.fill("");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].ingredientOverrides).toEqual({ "0": "3" });
  await review.getByRole("button", { name: "Back to shopping", exact: true }).click();
  await expect(trigger).toBeFocused();

  await trigger.press("Enter");
  await amount.fill("200 g");
  await amount.press("Escape");
  await expect(review).toHaveCount(0);
  const shortage = page.getByRole("checkbox", { name: "Bought rice 150 g", exact: true });
  await expect(shortage).toBeFocused();
  await expect(shortage).not.toBeChecked();
  await expect(page.getByRole("button", { name: "For this dinner", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await read(request)).state.meals[TODAY].ingredientOverrides).toEqual({ "0": "3", "2": "200 g" });
  const { state } = await read(request);
  expect(state.meals[TODAY].recipe).toEqual(source);
  expect(state.pantry).toEqual(pantry);
  expect(state.shoppingChecked).toEqual({});
});

test("timer setup is optional and replacing an active timer requires an explicit choice", async ({ page, request }) => {
  await save(request, { ...empty(), meals: { [TODAY]: meal(await recipe(request)) } });
  await page.goto("/"); await navigate(page, "Plan");
  await page.getByRole("button", { name: "Cook this dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true });
  await expect(cooking.getByRole("region", { name: "Timer setup", exact: true })).toHaveCount(0);
  await expect(cooking.getByRole("button", { name: "Resume timer", exact: true })).toHaveCount(0);
  await cooking.getByRole("button", { name: "Set timer", exact: true }).click();
  await page.clock.pauseAt(new Date(`${TODAY}T12:10:00+03:00`));
  await cooking.getByRole("button", { name: "Start 5 min timer", exact: true }).click();
  await page.clock.fastForward("00:00:30");
  await expect(cooking.getByRole("timer")).toHaveText("04:30");
  await cooking.getByRole("button", { name: "Change timer", exact: true }).click();
  await cooking.getByRole("button", { name: "Start 1 min timer", exact: true }).click();
  await expect(cooking.getByRole("alert")).toContainText("Replace your running timer");
  await expect(cooking.getByRole("timer")).toHaveText("04:30");
  await cooking.getByRole("button", { name: "Keep current timer", exact: true }).click();
  await expect(cooking.getByRole("timer")).toHaveText("04:30");
  await cooking.getByRole("button", { name: "Start 1 min timer", exact: true }).click();
  await cooking.getByRole("button", { name: "Replace timer", exact: true }).click();
  await expect(cooking.getByRole("timer")).toHaveText("01:00");
  await expect(cooking.getByRole("region", { name: "Timer setup", exact: true })).toHaveCount(0);
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await expect(cooking.getByRole("timer")).toHaveText("01:00");
});

test("a seventh refinement keeps all six existing exclusions and retains its draft", async ({ page }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Dinner request", exact: true });
  await input.fill("Tomato Rice");
  await page.getByRole("button", { name: "Find my dinner", exact: true }).click();
  await expect(page.locator(".chef-answer")).toBeVisible();
  const filters = ["without salmon", "without peanuts", "without milk", "without eggs", "without lentils", "without mushrooms"];
  for (const filter of filters) {
    await input.fill(filter);
    const response = page.waitForResponse(r => r.url().endsWith("/api/chef"));
    await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
    expect((await response).ok()).toBeTruthy();
  }
  await input.fill("without tomato");
  await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
  await expect(input).toHaveValue("without tomato");
  await expect(page.locator(".chef-refinements button")).toHaveCount(6);
  for (const filter of filters) await expect(page.getByRole("button", { name: `Remove refinement ${filter}`, exact: true })).toBeVisible();
  await expect(page.getByText(/Six refinements are active/)).toBeVisible();
});

for (const question of ["What can I cook with eggplant?", "Can you find a dinner with eggplant?"]) {
  test(`Chef refinements and chip removal keep the latest dinner question: ${question}`, async ({ page }) => {
    await page.goto("/");
    const input = page.getByRole("textbox", { name: "Dinner request", exact: true });
    async function submit(text: string, button: string) {
      await input.fill(text);
      const response = page.waitForResponse(r => r.url().endsWith("/api/chef") && r.request().method() === "POST");
      await page.getByRole("button", { name: button, exact: true }).click();
      const result = await response;
      expect(result.ok()).toBeTruthy();
      return result.request().postDataJSON();
    }
    await submit("Find a dinner with rice and tomato", "Find my dinner");
    await expect(page.locator(".chef-request")).toHaveText("Find a dinner with rice and tomato");
    await submit("without fish", "Update dinner ideas");
    await expect(page.getByRole("button", { name: "Remove refinement without fish", exact: true })).toBeVisible();
    expect(await submit(question, "Update dinner ideas")).toMatchObject({ query: question, refinements: ["without fish"] });
    await expect(page.locator(".chef-request")).toHaveText(question);
    expect(await submit("without milk", "Update dinner ideas")).toMatchObject({ query: question, refinements: ["without fish", "without milk"] });
    const refreshed = page.waitForResponse(r => r.url().endsWith("/api/chef") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Remove refinement without fish", exact: true }).click();
    const response = await refreshed;
    expect(response.ok()).toBeTruthy();
    expect(response.request().postDataJSON()).toMatchObject({ query: question, refinements: ["without milk"] });
    await expect(page.locator(".chef-request")).toHaveText(question);
  });
}

test("oversized dinner refinements preserve the draft and choices until corrected without truncating exclusions", async ({ page, request }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Dinner request", exact: true });
  await input.fill("Find a dinner with rice and tomato");
  await page.getByRole("button", { name: "Find my dinner", exact: true }).click();
  await expect(page.locator(".recipe-card").first()).toContainText("Tomato Rice");
  const before = await read(request);
  const oversized = "a comforting dinner. ".repeat(10) + "without rice";
  await input.fill(oversized);
  await expect(input).toHaveAttribute("aria-invalid", "true");
  const refinementError = page.getByRole("region", { name: "Ask Chef", exact: true }).getByRole("alert");
  await expect(refinementError).toContainText("Keep dinner refinements to 200 characters");
  await expect(page.getByRole("button", { name: "Update dinner ideas", exact: true })).toBeDisabled();
  await input.press("Control+Enter");
  await expect(input).toHaveValue(oversized);
  await expect(page.locator(".chef-refinements button")).toHaveCount(0);
  await expect(page.locator(".recipe-card").first()).toContainText("Tomato Rice");
  const corrected = "comforting. ".repeat(15).padEnd(188, " ") + "without rice";
  expect(corrected.length).toBe(200);
  await input.fill(corrected);
  await expect(input).toHaveAttribute("aria-invalid", "false");
  await expect(refinementError).toHaveCount(0);
  const response = page.waitForResponse(r => r.url().endsWith("/api/chef") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
  const result = await response;
  expect(result.ok()).toBeTruthy();
  expect(result.request().postDataJSON().refinements).toEqual([corrected]);
  expect((await result.json()).retrieval.constraintExcludedCount).toBeGreaterThan(0);
  await expect(page.locator(".chef-refinements button")).toHaveText([`${corrected} ×`]);
  await expect(page.locator(".recipe-card").filter({ hasText: "Tomato Rice" })).toHaveCount(0);
  expect(await read(request)).toEqual(before);
  await restartDiscovery(page);
  const longQuestion = "What can I cook with eggplant? " + "Please use the approved recipe collection. ".repeat(5);
  await input.fill(longQuestion);
  await expect(input).toHaveAttribute("aria-invalid", "false");
  await expect(page.getByRole("button", { name: "Find my dinner", exact: true })).toBeEnabled();
});

test("a second bought batch of the same shortage can reach pantry after the first dinner is cooked", async ({ page, request }) => {
  const source = { ...await recipe(request), ingredients: [{ name: "rice", measure: "200 g" }] };
  const firstDate = "2026-10-24";
  await save(request, { ...empty(), meals: { [firstDate]: { ...meal(source), id: "saturday-dinner", date: firstDate } } });
  await page.goto("/"); await navigate(page, "Shopping");
  await page.getByRole("checkbox", { name: "Bought rice 200 g", exact: true }).click();
  await page.getByRole("button", { name: "Add bought items to pantry", exact: true }).click();
  await page.getByRole("dialog", { name: "Add bought items to pantry", exact: true }).getByRole("button", { name: "Confirm pantry additions", exact: true }).click();
  expect((await readAfterSave(page, request)).state.shoppingPurchases).toHaveLength(1);
  await navigate(page, "Plan");
  await page.getByRole("button", { name: /^Cook Tomato Rice / }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  const finish = page.getByRole("region", { name: "Complete dinner", exact: true });
  await finish.getByRole("checkbox").check();
  await finish.getByRole("button", { name: "Mark dinner cooked", exact: true }).click();
  await expect.poll(async () => (await read(request)).state.pantry[0]?.measure).toBe("0 g");
  const used = (await read(request)).state as KitchenState;
  expect(used.meals[firstDate].status).toBe("cooked");
  await page.goto("/"); await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: "Choose for tonight: Tomato Rice", exact: true }).click();
  await expect.poll(async () => (await read(request)).state.meals[TODAY]?.recipeId).toBe(source.id);
  await navigate(page, "Shopping");
  await expect(page.locator(".purchase-history > summary")).toHaveText("Pantry additions (1)");
  await expect(page.getByRole("button", { name: "Add bought items to pantry", exact: true })).toHaveCount(0);
  const bought = page.getByRole("region", { name: "To buy", exact: true })
    .getByRole("checkbox", { name: "Bought rice 200 g", exact: true });
  await expect(bought).not.toBeChecked();
  await bought.click();
  await page.getByRole("button", { name: "Add bought items to pantry", exact: true }).click();
  await page.getByRole("dialog", { name: "Add bought items to pantry", exact: true }).getByRole("button", { name: "Confirm pantry additions", exact: true }).click();
  const { state: updated } = await readAfterSave(page, request);
  expect(updated.shoppingPurchases).toHaveLength(2);
  expect(updated.pantry.map(p => p.measure)).toEqual(["0 g", "200 g"]);
  const [first, second] = updated.shoppingPurchases!;
  expect(first.items[0].key).toBe(second.items[0].key);
  expect(first.items[0].cycleId).not.toBe(second.items[0].cycleId);
  await page.reload(); await navigate(page, "Shopping");
  await expect(page.locator(".purchase-history > summary")).toHaveText("Pantry additions (2)");
  await expect(page.getByRole("button", { name: "Add bought items to pantry", exact: true })).toHaveCount(0);
  expect((await read(request)).state.pantry).toEqual(updated.pantry);
});

test("a day chosen in Plan survives browsing, recipe discussion and starting a new search", async ({ page, request }) => {
  const friday = "2026-10-30";
  await page.goto("/"); await navigate(page, "Plan");
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  await page.getByRole("button", { name: "Choose dinner Fri, Oct 30", exact: true }).click();
  await page.getByRole("button", { name: "Browse recipes", exact: true }).click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  await discussFirstRecipe(page);
  await expect(page.getByRole("textbox", { name: "Dinner day", exact: true })).toHaveValue(friday);
  await restartDiscovery(page);
  await expect(page.getByRole("textbox", { name: "Dinner day", exact: true })).toHaveValue(friday);
  await expect(page.getByRole("status").filter({ hasText: "Choosing dinner for Friday, October 30." })).toBeVisible();
  await page.getByRole("button", { name: "Choose for Friday: Beef Stew", exact: true }).click();
  await expect.poll(async () => Object.keys((await read(request)).state.meals)).toEqual([friday]);
});
