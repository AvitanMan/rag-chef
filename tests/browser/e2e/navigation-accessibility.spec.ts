import { expect, test, type Locator } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { Recipe } from "../../../app/lib/recipe-types";
import { readAfterSave, saved } from "./pending-kitchen-outbox";

function contrast(foreground: string, background: string, opacity = 1) {
  function channels(color: string) {
    return color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
  }
  function luminance(rgb: number[]) {
    const linear = rgb.map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  }
  const surface = channels(background);
  const visibleColor = channels(foreground).map((value, i) => value * opacity + surface[i] * (1 - opacity));
  const a = luminance(visibleColor), b = luminance(surface);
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
  return style.surface;
}

async function expectAboveMobileNavigation(control: Locator) {
  await expect(control).toBeVisible();
  const page = control.page();
  const [controlBox, navBox] = await Promise.all([control.boundingBox(), page.locator(".mobile-nav").boundingBox()]);
  expect(controlBox!.y).toBeGreaterThanOrEqual(0);
  expect(controlBox!.y + controlBox!.height).toBeLessThanOrEqual(navBox!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test("Pantry accepts the first navigation click once the app can handle it", async ({ page }) => {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*", async route => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.continue();
  });
  const pantry = page.getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: /^Pantry(?:,|$)/ });
  const theme = page.getByRole("button", { name: "Dark mode", exact: true });
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(pantry).toBeVisible();
    await expect(pantry).toBeDisabled();
    await expect(theme).toBeDisabled();
  } finally {
    scripts.resolve();
  }
  await pantry.click();
  await expect(pantry).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 1, name: "Pantry", exact: true })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search pantry", exact: true })).toBeEnabled();
  await expect(theme).toBeEnabled();
});

test("ordinary navigation and browser Back and Forward restore each view's scroll position", async ({ page }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 540 });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const recipes = nav.getByRole("button", { name: "Recipes", exact: true });
  const plan = nav.getByRole("button", { name: "Plan", exact: true });
  const expectPosition = async (button: Locator, top: number) => {
    await expect(button).toHaveAttribute("aria-current", "page");
    // Ordinary navigation restores the position on the next frame.
    await page.evaluate(() => new Promise<number>(resolve => requestAnimationFrame(resolve)));
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(top);
  };

  await recipes.click();
  await expect(page.locator(".recipe-card").first()).toBeVisible();
  await expectPosition(recipes, 0);
  await page.evaluate(() => window.scrollTo({ top: 240, behavior: "instant" }));
  await expectPosition(recipes, 240);
  await plan.click();
  await expectPosition(plan, 0);
  await page.evaluate(() => window.scrollTo({ top: 80, behavior: "instant" }));
  await expectPosition(plan, 80);
  await recipes.click();
  await expectPosition(recipes, 240);
  await page.goBack();
  await expectPosition(plan, 80);
  await page.goForward();
  await expectPosition(recipes, 240);
});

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
  test(`Settings marks the current page independently of hover and focus in ${theme} mode`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    const settings = page.getByRole("button", { name: "Settings", exact: true });
    const chef = page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Chef", exact: true });
    const markerWidth = () => settings.evaluate(el => parseFloat(getComputedStyle(el, "::before").borderBlockEndWidth));

    await expect(settings).toBeEnabled();
    await settings.hover();
    await expect(chef).toHaveAttribute("aria-current", "page");
    expect(await markerWidth()).toBe(0);
    const before = await settings.boundingBox();
    await settings.press("Enter");
    await expect(settings).toHaveAttribute("aria-current", "page");
    await page.mouse.move(0, 0);
    await settings.press("Tab");
    await expect(settings).not.toBeFocused();
    const marker = await settings.evaluate(el => {
      const css = getComputedStyle(el, "::before");
      return { color: css.borderBlockEndColor, content: css.content, fill: getComputedStyle(el).backgroundColor };
    });
    expect(marker.content).not.toBe("none");
    expect(await markerWidth()).toBeGreaterThanOrEqual(2);
    expect(contrast(marker.color, marker.fill)).toBeGreaterThanOrEqual(3);
    expect(await settings.boundingBox()).toMatchObject({ width: before!.width, height: before!.height });
    await page.locator(".topbar").screenshot({ path: info.outputPath("settings-current.png") });

    await chef.press("Enter");
    await expect(chef).toHaveAttribute("aria-current", "page");
    await expect(settings).not.toHaveAttribute("aria-current", "page");
    expect(await markerWidth()).toBe(0);
  });

  test(`recipe unit selection stays distinct from keyboard focus in ${theme} mode`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    const recipes = nav.getByRole("button", { name: "Recipes", exact: true });
    await expect(recipes).toBeEnabled();
    await recipes.press("Enter");
    await page.getByRole("button", { name: "View Tomato Rice", exact: true }).press("Enter");
    const drawer = page.getByRole("dialog", { name: "Tomato Rice", exact: true });
    const original = drawer.getByRole("button", { name: "Original", exact: true });
    const metric = drawer.getByRole("button", { name: "Metric", exact: true });

    async function checkSelection(selected: Locator, unselected: Locator) {
      await expect(selected).toHaveAttribute("aria-pressed", "true");
      await expect(unselected).toHaveAttribute("aria-pressed", "false");
      await expect(selected).toHaveCSS("text-decoration-line", "underline");
      await expect(unselected).toHaveCSS("text-decoration-line", "none");
      const marker = await selected.evaluate(button => {
        const css = getComputedStyle(button);
        return { color: css.textDecorationColor, fill: css.backgroundColor, thickness: parseFloat(css.textDecorationThickness) };
      });
      expect(marker.thickness).toBeGreaterThanOrEqual(2);
      expect(contrast(marker.color, marker.fill)).toBeGreaterThanOrEqual(3);
    }

    await tabTo(original);
    await checkFocus(original);
    await checkSelection(metric, original);
    await page.keyboard.press("Space");
    await checkSelection(original, metric);
    await page.keyboard.press("Tab");
    await checkFocus(metric);
    await checkSelection(original, metric);
    await page.screenshot({ path: info.outputPath("recipe-units.png") });
    await page.keyboard.press("Enter");
    await checkSelection(metric, original);
    await checkFocus(metric);
  });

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
    const chef = nav.getByRole("button", { name: "Chef", exact: true });
    await expect(chef).toHaveAttribute("aria-current", "page");
    const selected = await chef.evaluate((button, mobile) => {
      const style = getComputedStyle(button), marker = getComputedStyle(button, "::before");
      return {
        text: style.color, fill: style.backgroundColor,
        edge: mobile ? marker.borderTopColor : marker.borderInlineStartColor,
        width: parseFloat(mobile ? marker.borderTopWidth : marker.borderInlineStartWidth),
        content: marker.content,
      };
    }, isMobile);
    expect(selected.content).not.toBe("none");
    expect(selected.width).toBeGreaterThanOrEqual(2);
    expect(contrast(selected.edge, selected.fill)).toBeGreaterThanOrEqual(3);
    expect(contrast(selected.text, selected.fill)).toBeGreaterThanOrEqual(4.5);
    await expect(nav.getByRole("button", { name: "Shopping, 2 items to buy" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Pantry, 1 ingredient" })).toBeVisible();
    await expect(nav.getByRole("button")).toHaveText(["Plan", "Chef", "Recipes", /^Shopping/, /^Pantry/]);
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
    await checkFocus(chef);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(plan).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);

    await page.getByRole("button", { name: /^Cook Tomato Rice / }).press("Enter");
    const exitCooking = page.getByRole("dialog").getByRole("button", { name: /Exit cooking/ });
    await exitCooking.focus();
    const header = await checkFocus(exitCooking);
    const exitText = await exitCooking.evaluate(button => getComputedStyle(button).color);
    expect(contrast(exitText, header)).toBeGreaterThanOrEqual(4.5);
    await exitCooking.press("Enter");

    await nav.getByRole("button", { name: /^Shopping/ }).press("Enter");
    const rice = page.getByRole("checkbox", { name: "Bought rice 200 g", exact: true });
    await rice.press("Space");
    await page.locator(".bought-items > summary").press("Enter");
    await expect(rice).toBeChecked();
    await rice.focus();
    const shoppingSurface = await checkFocus(rice);
    const checkColor = await rice.evaluate(input => getComputedStyle(input).accentColor);
    expect(contrast(checkColor, shoppingSurface)).toBeGreaterThanOrEqual(3);
    const boughtAmount = page.locator(".bought-items label").filter({ has: rice }).locator("small");
    const amount = await boughtAmount.evaluate(element => {
      const { color, opacity } = getComputedStyle(element);
      return { color, opacity: Number(opacity) };
    });
    expect(contrast(amount.color, shoppingSurface, amount.opacity)).toBeGreaterThanOrEqual(4.5);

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

test("keyboard dinner without a model validates purchases, deducts exact stock and supports Undo", async ({ page, request }, info) => {
  await page.clock.setFixedTime(new Date("2026-10-22T12:00:00+03:00"));
  const model = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
  expect(new URL(model).hostname).toBe("127.0.0.1");
  const { revision } = await saved(request);
  const state = { schemaVersion: 2, migratedLegacy: true, meals: {}, pantry: [], shoppingChecked: {} };
  expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const nav = (name: RegExp) => page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name });
  async function reach(control: Locator) {
    await tabTo(control);
    await expect(control).toBeFocused();
    await expect.poll(() => control.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.matches(":focus-visible") && box.left >= 0 && box.right <= innerWidth
        && document.documentElement.scrollWidth <= innerWidth
        && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), { message: `Visible keyboard focus on ${control}` }).toBe(true);
  }
  async function press(control: Locator, key = "Enter") {
    await reach(control);
    await page.keyboard.press(key);
  }
  expect((await request.post(model, { data: { unavailable: true, resetCalls: true } })).ok()).toBeTruthy();
  try {
    await page.goto("/");
    await expect(page.locator(".save-indicator")).toHaveText("Saved");
    await press(nav(/^Pantry/));
    const add = page.locator("details.pantry-add-disclosure");
    await expect(add).toBeVisible();
    if (await add.getAttribute("open") === null) await press(add.locator("summary"));
    await reach(page.getByRole("textbox", { name: "New pantry ingredient" }));
    await page.keyboard.type("2 tomato");
    await press(button("Add to pantry"));
    await press(button("Confirm ingredients"));
    const stocked = await readAfterSave(page, request);
    expect(stocked.state.pantry).toMatchObject([{ name: "tomato", measure: "2" }]);

    await press(nav(/^Recipes/));
    await reach(page.getByRole("searchbox", { name: "Search recipes" }));
    await page.keyboard.type("Tomato Rice");
    await press(button("Choose for tonight: Tomato Rice"));
    const heading = page.getByRole("region", { name: "Chosen dinner" })
      .getByRole("heading", { name: "Tomato Rice", exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await press(button("Shop for this dinner"));
    const shopping = page.getByRole("region", { name: "Dinner shopping context" });
    await expect(shopping.getByRole("heading", { name: "Tomato Rice", exact: true })).toBeFocused();
    await press(page.getByRole("checkbox", { name: "Bought rice 200 g" }), "Space");
    const checked = await readAfterSave(page, request);
    expect(checked.state.pantry).toEqual(stocked.state.pantry);
    await press(button("Add bought items to pantry"));
    const amount = page.getByRole("textbox", { name: "Amount bought rice" });
    const confirm = button("Confirm pantry additions");
    await reach(amount);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("0 g");
    const error = page.locator(".purchase-bought-amount").getByRole("alert");
    await expect(error).toContainText("Enter a positive purchased amount");
    await expect(amount).toHaveAccessibleDescription(/Enter a positive purchased amount/);
    await expect(amount).toHaveCSS("outline-style", "solid");
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(amount).toBeFocused();
    await expect(confirm).toBeDisabled();
    expect(await readAfterSave(page, request)).toEqual(checked);
    await page.screenshot({ path: info.outputPath("invalid-purchase.png"), scale: "css" });
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("300 g");
    await expect(error).toHaveCount(0);
    await press(confirm);
    const bought = await readAfterSave(page, request);
    expect(bought.state.pantry).toMatchObject([...stocked.state.pantry, { name: "rice", measure: "300 g" }]);

    await press(button("Back to dinner"));
    await press(button("Cook dinner"));
    const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice" });
    await expect(cooking).toContainText("Rinse the rice.");
    await press(cooking.getByRole("button", { name: /Next step/ }));
    await expect(cooking).toContainText("Simmer the rice and tomatoes for 10 minutes.");
    await press(button("Finish cooking"));
    const deduct = cooking.getByRole("checkbox", { name: "Deduct pantry amounts" });
    await expect(deduct).not.toBeChecked();
    await press(deduct, "Space");
    await press(button("Mark dinner cooked"));
    await expect(cooking).toHaveCount(0);
    await expect(heading).toBeFocused();
    const cooked = await readAfterSave(page, request);
    expect(cooked.state.pantry).toEqual([
      { ...bought.state.pantry[0], measure: "0" },
      { ...bought.state.pantry[1], measure: "100 g" },
    ]);
    await press(button("Undo cooked"));
    const restored = await readAfterSave(page, request);
    expect(restored.state.pantry).toEqual(bought.state.pantry);
    expect(restored.state.meals).toEqual(bought.state.meals);
    await expect(button("Cook dinner")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("restored-dinner.png"), scale: "css" });
    expect((await (await request.get(model)).json()).calls).toEqual([]);
  } finally {
    await request.post(model, { data: { unavailable: false } });
  }
});
