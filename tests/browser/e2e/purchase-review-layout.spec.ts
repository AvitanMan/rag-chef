import { expect, test, type Locator } from "@playwright/test";
import { createPlannedMeal, weekStart } from "../../../app/lib/kitchen-state";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { shoppingForWeek } from "../../../app/lib/shopping-purchases";
import { saved } from "./pending-kitchen-outbox";

const today = "2026-10-22";
const tomato = "tomatoes with basil and roasted garlic from the farmers market";
const recipe: Recipe = {
  id: "test-tomato-rice", title: "Tomato rice", category: "Dinner", cuisine: "", tags: [], image: null,
  source: { name: "Test kitchen", url: "https://example.test/rice" }, sourceUrl: "https://example.test/rice",
  ingredients: [{ name: "rice", measure: "300 g" }, { name: tomato, measure: "2" }], instructions: ["Cook the rice."],
};

async function expectReachable(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  expect(await control.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.width >= 44 && r.height >= 44 &&
      [r.top + 1, r.bottom - 1].every(y => el.contains(document.elementFromPoint(r.x + r.width / 2, y)));
  }), "The full touch target is reachable above the footer").toBe(true);
}

for (const theme of ["light", "dark"] as const) {
  test(`purchase quantities, batch details and footer are reachable in ${theme} mode`, async ({ page, request, isMobile }) => {
    const meal = createPlannedMeal(today, recipe);
    const state: KitchenState = { schemaVersion: 2, migratedLegacy: true, meals: { [today]: meal }, pantry: [], shoppingChecked: {} };
    for (const item of shoppingForWeek(state, weekStart(today), today)) state.shoppingChecked[item.key] = true;
    const { revision } = await saved(request);
    expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();

    await page.clock.setFixedTime(new Date(today + "T12:00:00+03:00"));
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await page.getByRole("button", { name: "Shop for this dinner" }).click();
    const trigger = page.getByRole("button", { name: "Add bought items to pantry", exact: true });
    const dialog = page.getByRole("dialog", { name: "Add bought items to pantry" });
    const region = dialog.getByRole("region", { name: "Purchased ingredients" });
    const riceAmount = dialog.getByLabel("Amount bought rice", { exact: true });
    const secondAmount = dialog.getByLabel(`Amount bought ${tomato}`, { exact: true });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    const confirm = dialog.getByRole("button", { name: "Confirm pantry additions" });

    for (const [width, height] of isMobile ? [[320, 568], [390, 844]] : [[1440, 900]]) {
      await page.setViewportSize({ width, height });
      await trigger.click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(riceAmount).toHaveValue("300 g");
      await expect(secondAmount).toHaveValue("2");
      await expectReachable(riceAmount);
      if (width > 320) await expectReachable(secondAmount);
      await expectReachable(cancel);
      await expectReachable(confirm);
      await region.focus();
      await page.keyboard.press("Tab");
      await expect(riceAmount).toBeFocused();
      await page.keyboard.press("Tab");
      const details = dialog.locator("summary").first();
      await expect(details).toBeFocused();
      await expect(details).toHaveCSS("outline-style", "solid");
      await expectReachable(details);
      await page.keyboard.press("Enter");
      const location = dialog.getByRole("combobox", { name: "Location for rice", exact: true });
      await page.keyboard.press("Tab");
      await expect(location).toBeFocused();
      await expectReachable(location);
      const date = dialog.getByLabel("Use by rice", { exact: true });
      await page.keyboard.press("Tab");
      await expect(date).toBeFocused();
      await expectReachable(date);
      if (width === 320) {
        expect(await region.evaluate(el => el.scrollHeight)).toBeGreaterThan(await region.evaluate(el => el.clientHeight));
      }
      await region.evaluate(el => { el.scrollTop = el.scrollHeight; });
      const skip = dialog.getByRole("button", { name: `Skip purchased ${tomato}`, exact: true });
      await expectReachable(skip);
      await expectReachable(cancel);
      await expectReachable(confirm);
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await cancel.click();
      await expect(trigger).toBeFocused();
    }
  });
}
