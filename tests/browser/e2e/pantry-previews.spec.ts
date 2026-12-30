import { test, expect, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { KitchenDocument, KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { isKitchenWrite } from "./kitchen-requests";
import { openPantry, showPantryBatches } from "./pantry-helpers";

const today = "2026-10-22", friday = "2026-10-23";
function recipe(title: string, measure = "200 g", name = "rice"): Recipe {
  return {
    id: title.toLowerCase().replaceAll(" ", "-"), title, servings: 2, image: null, category: "Dinner", cuisine: "Test",
    ingredients: [{ name, measure }], instructions: ["Cook until tender."], tags: [],
    source: { name: "Synthetic", url: "https://example.test/dinner" }, sourceUrl: "https://example.test/dinner",
  };
}
function kitchen(measure = "500 g", twoDinners = true): KitchenState {
  return {
    schemaVersion: 2, pantry: [{ id: "rice", name: "rice", measure }, { id: "beans", name: "beans", measure: "500 g" }],
    meals: {
      [friday]: createPlannedMeal(friday, recipe("Salmon Bowl"), true, { id: "later" }),
      ...(twoDinners ? { [today]: createPlannedMeal(today, recipe("Tomato Rice"), true, { id: "earlier" }) } : {}),
    }, shoppingChecked: {}, migratedLegacy: true,
  };
}
async function saved(request: APIRequestContext): Promise<KitchenDocument> {
  const response = await request.get("/api/kitchen");
  expect(response.ok()).toBeTruthy();
  return response.json();
}
async function write(request: APIRequestContext, state: KitchenState) {
  const { revision } = await saved(request);
  const response = await request.put("/api/kitchen", { data: { state, revision } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return saved(request);
}
function watch(page: Page) {
  const writes: string[] = [];
  page.on("request", request => { if (isKitchenWrite(request)) writes.push(request.postData() ?? ""); });
  return writes;
}
async function snapshot(page: Page, info: TestInfo, dialog: Locator, name: string) {
  expect(page.viewportSize()?.width).toBe(info.project.name === "mobile" ? 390 : 1280);
  expect(await dialog.locator(".kitchen-modal").evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled", scale: "css" });
}
async function edit(page: Page) {
  await page.locator("#pantry-row-rice").getByRole("button", { name: "Edit batch rice", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit batch rice", exact: true });
  await dialog.getByLabel("Amount on hand", { exact: true }).fill("300 g");
  return dialog;
}
async function shopping(page: Page, shortage: boolean) {
  await page.goto("/");
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await page.getByRole("navigation", { name: "Main navigation", exact: true }).getByRole("button", { name: /^Shopping/ }).click();
  const rice = page.getByRole("checkbox", { name: /Bought rice 100 g/i });
  if (shortage) await expect(rice).toHaveCount(1);
  else {
    await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
    await expect(rice).toHaveCount(0);
  }
}
test.beforeEach(async ({ page, baseURL }) => {
  expect(["127.0.0.1", "localhost"]).toContain(new URL(baseURL!).hostname);
  expect(new URL(baseURL!).port).not.toBe("3000");
  await page.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  await page.route("**/api/chef", route => route.abort());
});

test("the later dinner and weekly Shopping update once on Save, never on Cancel, and revert on Undo", async ({ page, request }, info) => {
  const original = await write(request, kitchen());
  const list = await page.context().newPage();
  await list.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  await openPantry(page);
  await showPantryBatches(page);
  const writes = watch(page);
  const inline = page.getByRole("textbox", { name: "Available rice", exact: true });
  await inline.fill("300 g");
  await expect(page.getByRole("region", { name: "Dinner impact" })).toContainText("Salmon Bowl");
  await inline.press("Escape");
  await expect(inline).toHaveValue("500 g");
  const dialog = await edit(page);
  const impact = dialog.getByRole("region", { name: "Dinner impact" });
  await expect(impact).toContainText("Fri, Oct 23 · Salmon Bowl");
  await expect(impact).not.toContainText("Tomato Rice");
  await expect(impact).toContainText("100 g reserved");
  await expect(impact).toContainText("rice · 0 g → 100 g");
  await dialog.locator(".kitchen-modal").evaluate(node => node.scrollTop = node.scrollHeight);
  await snapshot(page, info, dialog, "stock-change");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(await saved(request)).toEqual(original);
  expect(writes).toHaveLength(0);
  await shopping(list, false);
  await edit(page);
  await dialog.getByRole("button", { name: "Save batch correction" }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(async () => (await saved(request)).revision).toBe(original.revision + 1);
  expect((await saved(request)).state).toEqual(kitchen("300 g"));
  expect(writes).toHaveLength(1);
  await shopping(list, true);
  await page.getByRole("button", { name: "Undo last batch edit" }).click();
  await expect.poll(async () => (await saved(request)).state).toEqual(original.state);
  await shopping(list, false);
  expect(writes).toHaveLength(2);
  await list.close();
});

test("a second stocktake requires a fresh preview and keeps the local correction", async ({ page, request }, info) => {
  await write(request, kitchen());
  await openPantry(page);
  await showPantryBatches(page);
  const writes = watch(page);
  const dialog = await edit(page);
  const save = dialog.getByRole("button", { name: "Save batch correction" });
  const other = await write(request, kitchen("350 g"));
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("This batch changed");
  await expect(save).toBeDisabled();
  await expect(dialog.getByLabel("Amount on hand", { exact: true })).toHaveValue("300 g");
  await expect(dialog.getByRole("region", { name: "Dinner impact" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Review my correction" }).click();
  const impact = dialog.getByRole("region", { name: "Dinner impact" });
  await expect(impact).toContainText("rice · 50 g → 100 g");
  await dialog.locator(".kitchen-modal").evaluate(node => node.scrollTop = node.scrollHeight);
  await snapshot(page, info, dialog, "review-stock");
  expect(await saved(request)).toEqual(other);
  expect(writes).toHaveLength(0);
  await save.click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(async () => (await saved(request)).state).toEqual(kitchen("300 g"));
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await page.getByRole("button", { name: "Undo last batch edit" }).click();
  await expect.poll(async () => (await saved(request)).state).toEqual(other.state);
  expect(writes).toHaveLength(2);
});

async function compare(page: Page) {
  await page.route("**/api/recipes/catalog", route => route.fulfill({ json: {
    recipes: [recipe("Pilaf", "150 g"), recipe("Garlic Beans", "100 g", "beans")], metadataByRecipeId: {}, contentHashesByRecipeId: {},
  } }));
  await openPantry(page);
  for (const name of ["rice", "beans"]) await page.getByRole("button", { name: `Use ${name} tonight`, exact: true }).click();
  await page.getByRole("button", { name: "Find dinners", exact: true }).click();
  const trigger = page.getByRole("button", { name: "Compare Pilaf", exact: true });
  await trigger.focus();
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Compare dinners" });
  await expect(dialog.getByRole("heading", { name: "Compare dinners" })).toBeFocused();
  return { trigger, dialog, pilaf: dialog.getByRole("region", { name: "Pilaf" }), beans: dialog.getByRole("region", { name: "Garlic Beans" }) };
}
test("keyboard comparison refreshes both portions and day, dismisses to the card and saves only the chosen dinner", async ({ page, request }, info) => {
  const original = await write(request, kitchen("300 g", false));
  const writes = watch(page);
  const { trigger, dialog, pilaf, beans } = await compare(page);
  for (const option of [pilaf, beans]) await expect(option).toContainText("2 portions");
  await expect(pilaf).toContainText("rice · 50 g");
  await expect(beans).toContainText("rice · 0 g");
  await snapshot(page, info, dialog, "compare");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await dialog.getByLabel("Dinner date").fill("2026-10-26");
  await expect(pilaf).toContainText("Nothing extra");
  await dialog.getByLabel("Dinner date").fill(today);
  await dialog.getByLabel("Portions").fill("4");
  for (const option of [pilaf, beans]) await expect(option).toContainText("4 portions");
  await expect(pilaf).toContainText("rice · 200 g");
  await expect(beans).toContainText("rice · 0 g");
  await snapshot(page, info, dialog, "double");
  expect(await saved(request)).toEqual(original);
  expect(writes).toHaveLength(0);
  const choose = pilaf.getByRole("button", { name: "Choose Pilaf" });
  await choose.focus();
  await choose.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(async () => (await saved(request)).revision).toBe(original.revision + 1);
  const result = (await saved(request)).state!;
  expect(result.meals[today]).toMatchObject({ recipeId: "pilaf", servings: 4 });
  expect(result.meals[friday]).toEqual(original.state!.meals[friday]);
  expect(result.pantry).toEqual(original.state!.pantry);
  expect(Object.keys(result.meals)).toHaveLength(2);
  expect(writes).toHaveLength(1);
});

test("Pantry comparison and Plan copy keep a saved version with different cooking details", async ({ page, request }, info) => {
  const state = kitchen();
  state.meals[today] = createPlannedMeal(today, recipe("Pilaf", "200 g"));
  state.meals[friday] = createPlannedMeal(friday, recipe("Pilaf", "150 g"));
  const before = await write(request, state);
  const writes = watch(page);
  const { dialog, pilaf, beans } = await compare(page);
  await expect(pilaf).toContainText("View saved dinner and Compare with catalog");
  await expect(pilaf).not.toContainText("Extra to buy");
  await expect(pilaf.getByRole("button")).toHaveCount(0);
  await expect(beans.getByRole("button", { name: "Replace with Garlic Beans" })).toBeEnabled();
  await snapshot(page, info, dialog, "pantry-saved-version");
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("navigation", { name: "Main navigation", exact: true }).getByRole("button", { name: /^Plan/ }).click();
  await page.locator("#dinner-" + friday + " .meal-more > summary").click();
  await page.getByRole("combobox", { name: "Copy Fri, Oct 23 dinner", exact: true }).selectOption(today);
  const copy = page.getByRole("dialog", { name: "Replace dinner", exact: true });
  await expect(copy).toContainText("View saved dinner and Compare with catalog");
  await expect(copy.getByRole("button", { name: "Replace dinner" })).toHaveCount(0);
  await snapshot(page, info, copy, "copy-saved-version");
  await copy.getByRole("button", { name: "Keep current dinner" }).click();
  expect(await saved(request)).toEqual(before);
  expect(writes).toHaveLength(0);
});

test("a concurrent dinner save forces review before an explicit replacement", async ({ page, request }, info) => {
  await write(request, kitchen("300 g", false));
  const writes = watch(page);
  const { dialog, beans, pilaf } = await compare(page);
  const other = await write(request, kitchen("250 g"));
  await beans.getByRole("button", { name: "Choose Garlic Beans" }).click();
  await expect(dialog.getByRole("alert")).toContainText("saved kitchen changed");
  await expect(dialog).toContainText("replaces Tomato Rice");
  await expect(pilaf).toContainText("rice · 100 g");
  const replace = beans.getByRole("button", { name: "Replace with Garlic Beans" });
  await expect(replace).toBeDisabled();
  await snapshot(page, info, dialog, "review-options");
  expect(writes).toHaveLength(0);
  expect(await saved(request)).toEqual(other);
  await dialog.getByRole("button", { name: "Review updated options" }).click();
  await replace.click();
  await expect.poll(async () => (await saved(request)).state?.meals[today]?.recipeId).toBe("garlic-beans");
  expect((await saved(request)).state!.meals[friday]).toEqual(other.state!.meals[friday]);
  expect(writes).toHaveLength(1);
});

test("the fixture catalog supports swapping alternatives, unknown amounts and locked dates", async ({ page, request }) => {
  const state = kitchen("", false);
  state.meals[friday].locked = true;
  const before = await write(request, state);
  const writes = watch(page);
  await openPantry(page);
  for (const name of ["rice", "beans"]) await page.getByRole("button", { name: `Use ${name} tonight`, exact: true }).click();
  await page.getByRole("button", { name: "Find dinners", exact: true }).click();
  const trigger = page.getByRole("button", { name: "Compare Tomato Rice" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Compare dinners" });
  await expect(dialog.getByRole("region", { name: "Tomato Rice" })).toContainText(/Review .* before shopping/);
  const alternate = dialog.getByLabel("Compare with");
  await alternate.selectOption({ label: "Garlic Beans" });
  await expect(dialog.getByRole("region", { name: "Garlic Beans" })).toContainText("garlic");
  await alternate.selectOption({ label: "Salmon Bowl" });
  await expect(dialog.getByRole("region", { name: "Salmon Bowl" })).toContainText("salmon");
  await dialog.getByLabel("Dinner date").fill(friday);
  await expect(dialog).toContainText("Salmon Bowl is locked or cooked");
  await expect(dialog.getByRole("button", { name: /Choose|Replace/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(trigger).toBeFocused();
  expect(await saved(request)).toEqual(before);
  expect(writes).toHaveLength(0);
});

test("closing a correction while the saved kitchen is being checked cancels the write", async ({ page, request }) => {
  const before = await write(request, kitchen());
  const writes = watch(page);
  await openPantry(page);
  await showPantryBatches(page);
  const dialog = await edit(page);
  let release!: () => void;
  const paused = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/kitchen", async route => { await paused; await route.continue(); }, { times: 1 });
  const check = page.waitForRequest(request => request.url().endsWith("/api/kitchen") && request.method() === "GET");
  await dialog.getByRole("button", { name: "Save batch correction" }).click();
  const pending = await check;
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  release();
  await pending.response();
  await page.clock.runFor(750);
  expect(await saved(request)).toEqual(before);
  expect(writes).toHaveLength(0);
});

test("a narrow comparison keeps keyboard focus on reachable actions at enlarged text", async ({ page, request }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: "dark" });
  await write(request, kitchen("300 g", false));
  const { trigger, dialog, beans } = await compare(page);
  await page.addStyleTag({ content: "html { font-size: 150% !important; }" });
  const panel = dialog.locator(".kitchen-modal");
  expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.keyboard.press("Shift+Tab");
  const last = beans.getByRole("button", { name: "Choose Garlic Beans" });
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  for (const control of [last, close]) {
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport({ ratio: 1 });
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await control.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    })).toBe(true);
    if (control === last) {
      await page.screenshot({ path: info.outputPath("keyboard.png"), animations: "disabled", scale: "css" });
      await page.keyboard.press("Tab");
    }
  }
  await close.press("Enter");
  await expect(trigger).toBeFocused();
  expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
