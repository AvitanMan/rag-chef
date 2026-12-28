import { expect, test } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { Recipe } from "../../../app/lib/recipe-types";
import { saved } from "./pending-kitchen-outbox";

const today = "2026-10-22";
const ingredient = "Whole grain basmati rice with toasted pumpkin seeds from the bulk bin";
const recipe: Recipe = {
  id: "test-mushroom-rice", title: "Mushroom rice", image: null, category: "Dinner", cuisine: "", tags: [],
  source: { name: "Test kitchen", url: "https://example.test/rice" }, sourceUrl: "https://example.test/rice",
  ingredients: [{ name: ingredient, measure: "200 g" }], instructions: ["Cook the rice."],
};

for (const theme of ["light", "dark"] as const) {
  test(`all batch amounts can be read above the finish actions in ${theme} mode`, async ({ page, request, isMobile }) => {
    const meal = createPlannedMeal(today, recipe);
    const pantry = Array.from({ length: 8 }, (_, i) => ({
      id: `batch-${i}`, name: ingredient, measure: "25 g", location: "cupboard", useBy: today,
    }));
    const state = { schemaVersion: 2, meals: { [today]: meal }, pantry, shoppingChecked: {}, migratedLegacy: true };
    const { revision } = await saved(request);
    expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
    await page.clock.setFixedTime(new Date(`${today}T12:00:00+03:00`));
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
    const cooking = page.getByRole("dialog", { name: "Cooking Mushroom rice" });
    const review = cooking.getByRole("region", { name: "Complete dinner", exact: true });
    const deduct = review.getByRole("checkbox", { name: "Deduct pantry amounts", exact: true });
    const rows = review.getByRole("list", { name: "Pantry deductions" }).getByRole("listitem");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    const sizes = isMobile ? [[320, 568], [390, 844]] : [[1440, 900]];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await cooking.getByRole("button", { name: "Finish cooking", exact: true }).press("Enter");
      await expect(review.getByRole("heading", { name: recipe.title })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(deduct).toBeFocused();
      await expect(deduct).not.toBeChecked();
      await expect(rows).toHaveCount(0);
      const label = review.locator("label").filter({ has: page.getByRole("checkbox") });
      expect(await label.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return [rect.top + 1, rect.bottom - 1].every(y => el.contains(document.elementFromPoint(rect.left + rect.width / 2, y)));
      })).toBe(true);
      await page.keyboard.press("Space");
      await expect(rows).toHaveCount(pantry.length);
      for (const row of await rows.all()) {
        const fits = await row.evaluate(el => {
          el.scrollIntoView({ block: "start", behavior: "instant" });
          const fields = el.querySelectorAll("strong, small span, dt, dd");
          return Array.from(fields).every(field => {
            const rect = field.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth &&
              el.contains(document.elementFromPoint(rect.left + 1, rect.top + 1)) &&
              el.contains(document.elementFromPoint(rect.left + 1, rect.bottom - 1));
          });
        });
        expect(fits, `Read the whole batch at ${width}px`).toBe(true);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      // Resume tabbing from the checkbox after scrolling through the rows.
      for (const control of [review.getByRole("button", { name: "Back to directions" }), review.getByRole("button", { name: "Mark dinner cooked" })]) {
        await page.keyboard.press("Tab");
        await expect(control).toBeFocused();
        await expect(control).toHaveCSS("outline-style", "solid");
        await expect(control).toBeInViewport({ ratio: 1 });
        expect(await control.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })).toBe(true);
      }
      await page.keyboard.press("Shift+Tab");
      await expect(review.getByRole("button", { name: "Back to directions" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(cooking.getByRole("button", { name: "Finish cooking" })).toBeFocused();
    }
  });
}
