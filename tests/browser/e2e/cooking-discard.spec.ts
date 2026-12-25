import { expect, test, type Page } from "@playwright/test";
import { COOKING_SESSION_KEY } from "../../../app/lib/cooking-session";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { Recipe } from "../../../app/lib/recipe-types";
import { navigate, saved } from "./pending-kitchen-outbox";

const day = "2026-10-22";
const noon = new Date(`${day}T12:00:00+03:00`);
const discardName = "Discard cooking session";
const discardDialog = (page: Page) => page.getByRole("dialog", { name: discardName, exact: true });
const discardButton = (page: Page) => page.getByRole("button", { name: discardName, exact: true });
const resumeButton = (page: Page) => page.getByRole("button", { name: "Resume cooking", exact: true });
const storedSession = (page: Page) => page.evaluate(key => localStorage.getItem(key), COOKING_SESSION_KEY);

test.beforeEach(async ({ page, request }) => {
  const { recipes }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
  const recipe = recipes.find(item => item.id === "fixture-tomato-rice")!;
  const { revision } = await saved(request);
  const state = { schemaVersion: 2, meals: { [day]: createPlannedMeal(day, recipe) },
    pantry: [{ id: "rice-batch", name: "rice", measure: "300 g" }], shoppingChecked: {}, migratedLegacy: true };
  expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
  await page.clock.setFixedTime(noon);
  await page.goto("/");
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice", exact: true });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Start 10 min from this step", exact: true }).click();
  await expect(cooking.getByRole("button", { name: "Pause timer", exact: true })).toBeVisible();
  await cooking.getByRole("button", { name: /Exit cooking/ }).click();
  await expect(resumeButton(page)).toBeVisible();
});

test("Keep and Escape retain progress, and confirmed discard clears only the cooking session", async ({ page, request }) => {
  const kitchen = await saved(request);
  const session = await storedSession(page);
  expect(session).not.toBeNull();
  await navigate(page, "Recipes");
  const trigger = discardButton(page);
  const dialog = discardDialog(page);
  for (const choice of ["Keep", "Escape"]) {
    await trigger.focus();
    await trigger.press("Enter");
    const keep = dialog.getByRole("button", { name: "Keep cooking session", exact: true });
    await expect(keep).toBeFocused();
    await expect(dialog).toContainText("Tomato Rice");
    await expect(dialog).toContainText(/step 2 of 2/i);
    await expect(dialog).toContainText(/main timer/i);
    if (choice === "Keep") await keep.press("Enter");
    else await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await storedSession(page)).toBe(session);
  }

  await trigger.click();
  await dialog.getByRole("button", { name: discardName, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Recipes" })).toBeFocused();
  await expect(resumeButton(page)).toHaveCount(0);
  expect(await storedSession(page)).toBeNull();
  await page.reload();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await expect(resumeButton(page)).toHaveCount(0);
  expect(await saved(request)).toEqual(kitchen);
});

test("a timer finishing during discard review keeps the same session available to discard", async ({ page, request }) => {
  const kitchen = await saved(request);
  await discardButton(page).click();
  const dialog = discardDialog(page);
  await expect(dialog).toBeVisible();
  await page.clock.setFixedTime(new Date(noon.getTime() + 10 * 60_000));
  await expect.poll(async () => JSON.parse((await storedSession(page))!).timer.status).toBe("finished");
  await expect(dialog).toContainText(/step 2 of 2/i);
  await dialog.getByRole("button", { name: discardName, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await storedSession(page)).toBeNull();
  expect(await saved(request)).toEqual(kitchen);
});

test("a rejected discard keeps the reviewed progress available for retry", async ({ page, request }) => {
  const session = await storedSession(page);
  const kitchen = await saved(request);
  // Reject one actual removal, then let Retry use ordinary browser storage.
  await page.evaluate(key => {
    const original = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (name) {
      if (this === localStorage && name === key) {
        Storage.prototype.removeItem = original;
        throw new DOMException("Storage blocked", "SecurityError");
      }
      return original.call(this, name);
    };
  }, COOKING_SESSION_KEY);
  await discardButton(page).click();
  const dialog = discardDialog(page);
  await dialog.getByRole("button", { name: discardName, exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(await storedSession(page)).toBe(session);
  await dialog.getByRole("button", { name: discardName, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await storedSession(page)).toBeNull();
  expect(await saved(request)).toEqual(kitchen);
});

for (const change of ["edit", "replace", "remove"] as const) {
  test(`a second tab can ${change} the reviewed session without a stale discard`, async ({ page, context }) => {
    const other = await context.newPage();
    await other.clock.setFixedTime(noon);
    await other.goto("/");
    await expect(resumeButton(other)).toBeVisible();
    const session = await storedSession(page);
    await discardButton(page).click();
    const dialog = discardDialog(page);
    await expect(dialog).toBeVisible();
    if (change === "edit") {
      await resumeButton(other).click();
      const cooking = other.getByRole("dialog", { name: "Cooking Tomato Rice" });
      await cooking.getByRole("button", { name: "Previous", exact: true }).click();
      await expect(cooking).toContainText("Step 1");
    } else if (change === "replace") {
      await other.getByRole("button", { name: "Cook dinner", exact: true }).click();
      const replace = other.getByRole("dialog", { name: "Replace cooking session", exact: true });
      await replace.getByRole("button", { name: "Replace cooking session", exact: true }).click();
      await expect(other.getByRole("dialog", { name: "Cooking Tomato Rice" })).toBeVisible();
    } else {
      await discardButton(other).click();
      await discardDialog(other).getByRole("button", { name: discardName, exact: true }).click();
    }
    await expect(dialog).toHaveCount(0);
    if (change === "remove") {
      await expect(resumeButton(page)).toHaveCount(0);
      expect(await storedSession(page)).toBeNull();
    } else {
      const current = await storedSession(other);
      expect(current).not.toBeNull();
      expect(current).not.toBe(session);
      await resumeButton(page).click();
      const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice" });
      await expect(cooking).toContainText("Step 1");
      expect(await storedSession(page)).toBe(current);
    }
  });
}

test("confirm checks the reviewed snapshot even before a newer storage event is delivered", async ({ page }) => {
  await discardButton(page).click();
  const dialog = discardDialog(page);
  const confirm = dialog.getByRole("button", { name: discardName, exact: true });
  // A concurrent write has reached storage, while this dialog still displays step 2.
  const newer = await page.evaluate(key => {
    const session = JSON.parse(localStorage.getItem(key)!);
    const replacement = JSON.stringify({ ...session, step: 0 });
    localStorage.setItem(key, replacement);
    return replacement;
  }, COOKING_SESSION_KEY);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await resumeButton(page).click();
  await expect(page.getByRole("dialog", { name: "Cooking Tomato Rice" })).toContainText("Step 1");
  expect(await storedSession(page)).toBe(newer);
});
