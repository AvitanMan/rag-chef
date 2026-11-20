import { expect, test, type Locator } from "@playwright/test";
import { createPlannedMeal } from "../../app/lib/kitchen-state";
import type { Recipe } from "../../app/lib/recipe-types";
import { saved } from "./pending-kitchen-outbox";

function contrast(first: string, second: string) {
  function luminance(color: string) {
    const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(value => {
      const channel = Number(value) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function tabTo(control: Locator) {
  await expect(control).toBeVisible();
  const page = control.page();
  for (let stop = 0; stop < 40; stop++) {
    if (await control.evaluate(el => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(control).toBeFocused();
}

async function checkFocus(control: Locator) {
  await expect(control).toBeFocused();
  const style = await control.evaluate(element => {
    const css = getComputedStyle(element);
    let parent = element.parentElement!;
    while (parent.parentElement && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
    return { visible: element.matches(":focus-visible"), outline: css.outlineStyle, width: parseFloat(css.outlineWidth),
      ring: css.outlineColor, surface: getComputedStyle(parent).backgroundColor };
  });
  expect(style.visible).toBe(true);
  expect(style.outline).toBe("solid");
  expect(style.width).toBeGreaterThanOrEqual(2);
  expect(contrast(style.ring, style.surface)).toBeGreaterThanOrEqual(3);
}

async function expectAboveMobileNavigation(control: Locator) {
  await expect(control).toBeVisible();
  const page = control.page();
  const [controlBox, navBox] = await Promise.all([control.boundingBox(), page.locator(".mobile-nav").boundingBox()]);
  expect(controlBox!.y).toBeGreaterThanOrEqual(0);
  expect(controlBox!.y + controlBox!.height).toBeLessThanOrEqual(navBox!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test("Chef dinner picks follow the request and portions in keyboard order before Use soon", async ({ page, request, isMobile }) => {
  await page.clock.setFixedTime(new Date("2026-10-22T12:00:00+03:00"));
  const { revision } = await saved(request);
  const state = { schemaVersion: 2, migratedLegacy: true, meals: {}, shoppingChecked: {}, pantry: [
    { id: "rice", name: "rice", measure: "250 g" },
    { id: "tomato", name: "tomato", measure: "3", useBy: "2026-10-23" },
  ] };
  expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
  await page.goto("/");
  const cards = page.locator(".recipe-section .recipe-card");
  await expect(cards).toHaveCount(3);
  await expect(cards.locator(".estimate-outcome")).toHaveCount(3);
  const query = page.getByRole("textbox", { name: "Dinner request", exact: true });
  const portions = page.locator(".dinner-context > summary");
  const titles = cards.locator(".recipe-title-button");
  const useSoon = page.getByRole("region", { name: "Use soon", exact: true });

  for (const width of isMobile ? [320, 390] : [1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : width === 390 ? 844 : 900 });
    const [requestBox, portionsBox, firstBox, lastBox, useSoonBox] = await Promise.all(
      [query, portions, cards.first(), cards.last(), useSoon].map(control => control.boundingBox()),
    );
    if (isMobile) {
      expect(requestBox!.y + requestBox!.height).toBeLessThanOrEqual(portionsBox!.y);
      expect(portionsBox!.y + portionsBox!.height).toBeLessThanOrEqual(firstBox!.y);
      expect(lastBox!.y + lastBox!.height).toBeLessThanOrEqual(useSoonBox!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    } else {
      expect(portionsBox!.x).toBeGreaterThanOrEqual(requestBox!.x + requestBox!.width);
      expect(useSoonBox!.x).toBeGreaterThanOrEqual(requestBox!.x + requestBox!.width);
      expect(useSoonBox!.y).toBeLessThan(firstBox!.y);
    }
    await query.focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Find my dinner", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(portions).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(titles.first()).toBeFocused();
    for (const card of await cards.all()) {
      await tabTo(card.locator(".recipe-title-button"));
      await page.keyboard.press("Tab");
      await checkFocus(card.getByRole("button", { name: /^Choose for tonight:/ }));
    }
    await tabTo(cards.last().getByRole("button", { name: /^Ask about / }));
    await page.keyboard.press("Tab");
    await checkFocus(useSoon.getByRole("button", { name: "Review pantry", exact: true }));
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`keyboard navigation, counts and dinner controls are readable in ${theme} mode`, async ({ page, request, isMobile }) => {
    await page.clock.setFixedTime(new Date("2026-10-22T12:00:00+03:00"));
    const { recipes }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
    const meal = createPlannedMeal("2026-10-23", recipes.find(recipe => recipe.id === "fixture-tomato-rice")!);
    const { revision } = await saved(request);
    const state = { schemaVersion: 2, migratedLegacy: true, pantry: [{ id: "pear", name: "pear", measure: "1" }],
      meals: { [meal.date]: meal }, shoppingChecked: {} };
    expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
    await page.emulateMedia({ colorScheme: theme });
    if (isMobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("button", { name: "Chef", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("button", { name: "Shopping, 2 items to buy" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Pantry, 1 ingredient" })).toBeVisible();
    const query = page.getByRole("textbox", { name: "Dinner request" });
    if (isMobile) {
      await expectAboveMobileNavigation(query);
      await expectAboveMobileNavigation(page.getByRole("button", { name: "Find my dinner" }));
    }
    await tabTo(query);
    await checkFocus(query);
    const border = await query.evaluate(el => {
      const css = getComputedStyle(el);
      return { color: css.borderTopColor, fill: css.backgroundColor, width: parseFloat(css.borderTopWidth) };
    });
    expect(border.width).toBeGreaterThanOrEqual(1);
    expect(contrast(border.color, border.fill)).toBeGreaterThanOrEqual(3);
    const label = page.locator('label[for="chef-query"]');
    await expect(label).toHaveCSS("text-transform", "none");
    expect(await label.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(14);
    await page.keyboard.press("Tab");
    const submit = page.getByRole("button", { name: "Find my dinner" });
    await checkFocus(submit);
    const action = await submit.evaluate(el => {
      const css = getComputedStyle(el);
      return { color: css.color, fill: css.backgroundColor, height: el.getBoundingClientRect().height };
    });
    expect(contrast(action.color, action.fill)).toBeGreaterThanOrEqual(4.5);
    expect(action.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Shift+Tab");
    await checkFocus(query);
    const plan = nav.getByRole("button", { name: "Plan", exact: true });
    await plan.focus();
    await page.keyboard.press("Tab");
    await checkFocus(nav.getByRole("button", { name: "Chef", exact: true }));
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(plan).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);

    const recipesButton = nav.getByRole("button", { name: "Recipes", exact: true });
    await tabTo(recipesButton);
    await page.keyboard.press("Enter");
    if (isMobile) {
      const firstTitle = page.locator(".catalog-browser .recipe-title-button").first();
      await expectAboveMobileNavigation(firstTitle);
      await page.setViewportSize({ width: 320, height: 568 });
    }
    const collection = page.getByRole("group", { name: "Recipe collections" });
    // On mobile the navigation follows the results in DOM order.
    // Start at the selected collection to check the local tab sequence on both layouts.
    await collection.getByRole("button", { name: "All recipes" }).focus();
    await checkFocus(collection.getByRole("button", { name: "All recipes" }));
    const search = page.getByRole("searchbox", { name: "Search recipes" });
    await tabTo(search);
    await checkFocus(search);
    const portions = page.locator(".catalog-plan-controls .dinner-context > summary");
    await tabTo(portions);
    await checkFocus(portions);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("spinbutton", { name: "Chef portions" })).toBeVisible();
    if (isMobile) {
      await page.keyboard.press("Enter");
      const firstTitle = page.locator(".catalog-browser .recipe-title-button").first();
      await tabTo(firstTitle);
      await checkFocus(firstTitle);
      await expectAboveMobileNavigation(firstTitle);
      const title = await firstTitle.innerText();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog").getByRole("heading", { name: title, exact: true })).toBeVisible();
    }
  });
}
