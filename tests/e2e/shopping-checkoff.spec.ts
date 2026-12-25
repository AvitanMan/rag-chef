import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createPlannedMeal } from "../../app/lib/kitchen-state";
import type { KitchenState } from "../../app/lib/kitchen-types";
import type { Recipe } from "../../app/lib/recipe-types";
import { saved } from "./pending-kitchen-outbox";

const today = "2026-10-22";
const stock = { id: "existing-oats", name: "oats", measure: "500 g" };
const rice = (page: Page) => page.getByRole("checkbox", { name: "Bought rice 200 g", exact: true });
const tomato = (page: Page) => page.getByRole("checkbox", { name: "Bought tomato 2", exact: true });
const undo = (page: Page, name: string) => page.getByRole("button", { name: `Undo checking ${name}`, exact: true });

async function openDinnerShopping(page: Page, request: APIRequestContext, overrides: Partial<Pick<Recipe, "title" | "ingredients">> = {}) {
  const { revision } = await saved(request);
  const catalog = await request.get("/api/recipes/catalog");
  expect(catalog.ok()).toBe(true);
  const { recipes }: { recipes: Recipe[] } = await catalog.json();
  const meal = createPlannedMeal(today, { ...recipes.find(recipe => recipe.id === "fixture-tomato-rice")!, ...overrides });
  const state: KitchenState = { schemaVersion: 2, migratedLegacy: true, meals: { [today]: meal }, shoppingChecked: {}, pantry: [stock] };
  const response = await request.put("/api/kitchen", { data: { state, revision } });
  expect(response.ok(), await response.text()).toBe(true);
  await page.clock.setFixedTime(new Date(`${today}T12:00:00+03:00`));
  await page.goto("/");
  await page.getByRole("button", { name: "Shop for this dinner", exact: true }).click();
  await expect(page.getByRole("region", { name: "Dinner shopping context" }).getByRole("heading")).toBeFocused();
}

test("Space keeps moving through each shopping group and returns to the list", async ({ page, request, browserName }) => {
  await openDinnerShopping(page, request);
  await rice(page).focus();
  await page.keyboard.press("Space");
  await expect(tomato(page)).toBeFocused();
  await page.keyboard.press("Space");
  const summary = page.locator(".bought-items > summary");
  await expect(summary).toBeFocused();
  await expect(summary).toHaveText("Bought (2)");
  await page.keyboard.press("Enter");
  // macOS WebKit uses Option+Tab for traversal through every control.
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(rice(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(tomato(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(tomato(page)).toBeFocused();
  await expect(tomato(page)).not.toBeChecked();
  await expect(rice(page)).not.toBeChecked();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  expect(Object.values((await saved(request)).state!.shoppingChecked)).toEqual([false, false]);
  expect((await saved(request)).state!.pantry).toEqual([stock]);
});

test("pointer checks keep the next row unfocused and Undo restores just the latest item", async ({ page, request, isMobile }) => {
  await openDinnerShopping(page, request);
  if (isMobile) await rice(page).tap();
  else await rice(page).click();
  await expect(tomato(page)).not.toBeFocused();
  await expect(undo(page, "rice")).toBeVisible();
  const label = page.locator(".shopping-item label").getByText("tomato", { exact: true });
  if (isMobile) await label.tap();
  else await label.click();
  await expect(page.locator(".bought-items > summary")).not.toBeFocused();
  await expect(undo(page, "rice")).toHaveCount(0);
  await undo(page, "tomato").click();
  await expect(tomato(page)).not.toBeChecked();
  await expect(page.locator(".bought-items > summary")).toHaveText("Bought (1)");
  await expect(page.getByRole("button", { name: /^Undo checking / })).toHaveCount(0);
  await page.locator(".bought-items > summary").click();
  await expect(rice(page)).toBeChecked();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  const { state } = await saved(request);
  const key = await rice(page).getAttribute("data-shopping-key");
  expect(Object.keys(state!.shoppingChecked)).toHaveLength(2);
  expect(Object.keys(state!.shoppingChecked).filter(item => state!.shoppingChecked[item])).toEqual([key]);
  expect(state!.pantry).toEqual([stock]);
});

test("Undo fits a narrow screen and disappears when the shopping scope changes", async ({ page, request }) => {
  const name = "baby tomatoes with basil and roasted garlic";
  await page.setViewportSize({ width: 320, height: 568 });
  await openDinnerShopping(page, request, { ingredients: [{ name, measure: "200 g" }, { name: "zucchini", measure: "2" }] });
  await page.getByRole("checkbox", { name: `Bought ${name} 200 g` }).click();
  const recovery = undo(page, name);
  await expect(recovery).toBeVisible();
  expect(await recovery.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return rect.width >= 44 && rect.height >= 44 && rect.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
  })).toBe(true);
  await page.getByRole("button", { name: "Whole week", exact: true }).click();
  await expect(recovery).toHaveCount(0);
  await page.getByRole("button", { name: "For this dinner", exact: true }).click();
  await expect(recovery).toHaveCount(0);
  await expect(page.locator(".bought-items > summary")).toHaveText("Bought (1)");
});

test("using Undo from the keyboard returns focus to the restored checkbox", async ({ page, request }) => {
  await openDinnerShopping(page, request);
  await rice(page).press("Space");
  await expect(tomato(page)).toBeFocused();
  await undo(page, "rice").press("Enter");
  await expect(rice(page)).toBeFocused();
  await expect(rice(page)).not.toBeChecked();
  await expect(page.getByRole("button", { name: /^Undo checking / })).toHaveCount(0);
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  expect((await saved(request)).state!.pantry).toEqual([stock]);
});

test("a new check of the same weekly row by another cook invalidates the older Undo", async ({ page, request }) => {
  await openDinnerShopping(page, request);
  await rice(page).click();
  await expect(undo(page, "rice")).toBeVisible();
  await expect.poll(async () => Object.keys((await saved(request)).state!.shoppingCycles ?? {})).toHaveLength(1);
  const { revision, state } = await saved(request);
  const [key] = Object.keys(state!.shoppingCycles!);
  const response = await request.put("/api/kitchen", { data: { revision,
    state: { ...state, shoppingCycles: { [key]: "another-cooks-cycle" } } } });
  expect(response.ok(), await response.text()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(undo(page, "rice")).toHaveCount(0);
  await page.locator(".bought-items > summary").click();
  await expect(rice(page)).toBeChecked();
  const latest = await saved(request);
  expect(latest.state!.shoppingCycles![key]).toBe("another-cooks-cycle");
  expect(latest.state!.pantry).toEqual([stock]);
});

test("a confirmed purchase retires its check Undo and adds a single reviewed pantry batch", async ({ page, request }) => {
  await openDinnerShopping(page, request);
  await rice(page).click();
  await expect(undo(page, "rice")).toBeVisible();
  await page.getByRole("button", { name: "Add bought items to pantry", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add bought items to pantry" });
  expect((await saved(request)).state!.pantry).toEqual([stock]);
  await dialog.getByRole("button", { name: "Confirm pantry additions", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(undo(page, "rice")).toHaveCount(0);
  await expect.poll(async () => (await saved(request)).state!.pantry).toEqual([
    stock, expect.objectContaining({ name: "rice", measure: "200 g" }),
  ]);
  expect((await saved(request)).state!.shoppingPurchases).toHaveLength(1);
});
