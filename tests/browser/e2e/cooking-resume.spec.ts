import { expect, test, type Page } from "@playwright/test";
import { COOKING_SESSION_KEY, createCookingSession, type CookingSession, type CookingTimer } from "../../../app/lib/cooking-session";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { Recipe } from "../../../app/lib/recipe-types";
import { saved } from "./pending-kitchen-outbox";

const start = new Date("2026-10-22T12:00:00+03:00");
const recipe: Recipe = {
  id: "resume-skillet", title: "Tomato Skillet Eggs with Toast", image: null, category: "Dinner", cuisine: "", tags: [],
  source: { name: "Test kitchen", url: "https://example.test/skillet" }, sourceUrl: "https://example.test/skillet",
  ingredients: [{ name: "tomato", measure: "2" }, { name: "egg", measure: "2" }],
  instructions: ["Cut the tomatoes.", "Cook the sauce.", "Add the eggs.", "Cover the skillet.", "Serve with toast."],
};

function running(seconds: number): CookingTimer {
  const durationMs = seconds * 1000;
  return { status: "running", durationMs, remainingMs: durationMs, endAt: start.getTime() + durationMs };
}

async function openSavedSession(page: Page, changes: Partial<CookingSession> = {}) {
  const session = { ...createCookingSession(recipe, recipe.instructions, "Skillet method"), step: 1, ...changes };
  await page.addInitScript(({ key, session }) => {
    // Reloads and later visits must recover the progress actually saved by the app.
    if (location.protocol === "http:" && sessionStorage.getItem("resume-fixture") === null) {
      localStorage.setItem(key, JSON.stringify(session));
      sessionStorage.setItem("resume-fixture", "loaded");
    }
  }, { key: COOKING_SESSION_KEY, session });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Saved cooking session", exact: true });
  await expect(banner).toBeVisible();
  return banner;
}

test.beforeEach(async ({ request }) => {
  const { revision } = await saved(request);
  const state = { schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: true };
  expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
});

for (const theme of ["light", "dark"] as const) {
  test(`the cook can see the finished timer and resume step two on entry in ${theme} mode`, async ({ page, isMobile }) => {
    await page.clock.setFixedTime(start);
    await page.emulateMedia({ colorScheme: theme });
    const banner = await openSavedSession(page, { timerLabel: "Sauce", timer: running(300),
      extraTimers: [{ id: "rice", label: "Rice", status: "finished", remainingMs: 0, endAt: null, durationMs: 60_000 }] });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const resume = banner.getByRole("button", { name: "Resume cooking", exact: true });
    const priority = banner.locator(".resume-timer-priority");
    await expect(priority).toHaveText("Rice finished");
    for (const [width, height] of isMobile ? [[320, 568], [390, 844]] : [[1440, 900]]) {
      await page.setViewportSize({ width, height });
      const nav = await page.locator(".mobile-nav").boundingBox();
      for (const element of [banner.getByRole("heading", { name: recipe.title }), banner.getByText("Step 2 of 5", { exact: true }), priority, resume]) {
        await expect(element).toBeInViewport({ ratio: 1 });
        const box = (await element.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(nav?.y ?? height);
      }
      expect((await resume.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: `${process.env.RAG_CHEF_TEST_ARTIFACTS}/resume-${width}-${theme}.png`, scale: "css" });
    }
    const disclosure = banner.getByText("Timers (2)", { exact: true });
    await disclosure.focus();
    await page.keyboard.press("Enter");
    const list = banner.getByRole("list", { name: "Cooking timers" });
    await expect(list.getByRole("listitem").filter({ hasText: "Sauce" })).toContainText(/running.*05:00/i);
    await expect(list.getByRole("listitem").filter({ hasText: "Rice" })).toContainText(/finished.*00:00/i);
    await resume.focus();
    await page.keyboard.press("Enter");
    const cooking = page.getByRole("dialog", { name: `Cooking ${recipe.title}` });
    await expect(cooking.getByText("Skillet method", { exact: true })).toBeVisible();
    await expect(cooking.getByText(recipe.instructions[1], { exact: true })).toBeVisible();
    await cooking.getByRole("button", { name: /Exit cooking/ }).press("Enter");
    await expect(banner).toContainText("Step 2 of 5");
    await expect(resume).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(cooking).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(resume).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(banner.getByRole("button", { name: "Discard cooking session" })).toBeFocused();
  });
}

test("leaving cooking started from a saved dinner returns to Cook dinner", async ({ page, request }) => {
  await page.clock.setFixedTime(start);
  const day = "2026-10-22";
  const { revision, state } = await saved(request);
  expect((await request.put("/api/kitchen", { data: { revision,
    state: { ...state, meals: { [day]: createPlannedMeal(day, recipe) } },
  } })).ok()).toBeTruthy();
  await page.goto("/");
  const cook = page.getByRole("button", { name: "Cook dinner", exact: true });
  await cook.press("Enter");
  await expect(page.getByRole("dialog", { name: `Cooking ${recipe.title}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(cook).toBeFocused();
});

test("the next running timer counts down and simultaneous finishes survive leaving and reloading", async ({ page }) => {
  await page.clock.install({ time: start });
  const banner = await openSavedSession(page, { timer: running(300), timerLabel: "Sauce",
    extraTimers: ["Rice", "Oven"].map(label => ({ ...running(60), id: label, label })) });
  const priority = banner.locator(".resume-timer-priority");
  await expect(priority).toHaveText(/Rice running.*\d{2}:\d{2}/);
  const before = await priority.textContent();
  await page.clock.fastForward(5000);
  await expect(priority).not.toHaveText(before!);
  await expect(banner.getByRole("status")).toBeEmpty();
  await page.clock.fastForward(60_000);
  await expect(priority).toHaveText("Rice finished");
  const notice = banner.getByRole("status");
  await expect(notice).toContainText("Rice finished");
  await expect(notice).toContainText("Oven finished");
  const liveChanges = await notice.evaluateHandle(el => {
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver(records => changes.push(...records));
    observer.observe(el, { childList: true, characterData: true, subtree: true });
    return changes;
  });
  await page.clock.fastForward(5000);
  expect(await liveChanges.evaluate(changes => changes.length)).toBe(0);
  // The app is closed when Sauce's deadline passes.
  await page.goto("about:blank");
  await page.clock.fastForward(300_000);
  await page.goto("/");
  await expect(priority).toHaveText("Sauce finished");
  await page.reload();
  await banner.getByText("Timers (3)", { exact: true }).click();
  const list = banner.getByRole("list", { name: "Cooking timers" });
  await expect(list.getByRole("listitem").filter({ hasText: /finished.*00:00/i })).toHaveCount(3);
});

test("idle sessions show just the saved step and legacy paused timers use their default name", async ({ page }) => {
  const banner = await openSavedSession(page);
  await expect(banner).toContainText("Step 2 of 5");
  await expect(banner.locator(".resume-timer-priority")).toHaveCount(0);
  await expect(banner.getByText(/^Timers \(/)).toHaveCount(0);
  await banner.getByRole("button", { name: "Resume cooking" }).click();
  const cooking = page.getByRole("dialog", { name: `Cooking ${recipe.title}` });
  await cooking.getByRole("button", { name: "Set timer", exact: true }).click();
  await cooking.getByRole("button", { name: "Start 5 min timer", exact: true }).click();
  await cooking.getByRole("button", { name: "Pause timer", exact: true }).click();
  await expect(cooking.getByRole("button", { name: "Resume timer", exact: true })).toBeVisible();
  const paused = await cooking.getByRole("timer", { name: "Time remaining", exact: true }).innerText();
  await page.reload();
  const priority = banner.locator(".resume-timer-priority");
  await expect(priority).toContainText("Main timer paused");
  await expect(priority).toContainText(paused);
  await expect(banner.getByText(/^Timers \(/)).toHaveCount(0);
});

test("long timer names stay readable when the timer list expands on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const label = "Sauce".repeat(16);
  const paused = { status: "paused", remainingMs: 60_000, durationMs: 120_000, endAt: null } as const;
  const banner = await openSavedSession(page, { extraTimers: [
    { ...paused, id: "sauce", label }, { ...paused, id: "rice", label: "Rice" },
  ] });
  await expect(banner.locator(".resume-timer-priority")).toContainText(label);
  const disclosure = banner.getByText("Timers (2)", { exact: true });
  await disclosure.focus();
  await page.keyboard.press("Space");
  await expect(disclosure).toBeFocused();
  const list = banner.getByRole("list", { name: "Cooking timers" });
  await expect(list.getByRole("listitem").filter({ hasText: label })).toContainText(/paused.*01:00/i);
  const nameFits = await list.getByText(label, { exact: true }).evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    const row = el.closest("li")!.getBoundingClientRect();
    return [...text.getClientRects()].every(line => line.left >= row.left && line.right <= row.right + 1);
  });
  expect(nameFits).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("reloading a saved dinner keeps Resume cooking within reach above that dinner", async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.setFixedTime(start);
  const day = "2026-10-22";
  const meal = createPlannedMeal(day, recipe);
  const { revision } = await saved(request);
  const state = { schemaVersion: 2, pantry: [], meals: { [day]: meal }, shoppingChecked: {}, migratedLegacy: true };
  expect((await request.put("/api/kitchen", { data: { revision, state } })).ok()).toBeTruthy();
  const banner = await openSavedSession(page, { plannedMeal: meal, timerLabel: "Sauce",
    timer: { status: "paused", durationMs: 300_000, remainingMs: 250_000, endAt: null } });
  await page.reload();
  const chosen = page.getByRole("region", { name: "Chosen dinner", exact: true });
  await expect(chosen.getByRole("heading", { name: recipe.title })).toBeVisible();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const resume = banner.getByRole("button", { name: "Resume cooking", exact: true });
  await expect(resume).toBeInViewport({ ratio: 1 });
  const box = (await resume.boundingBox())!;
  const nav = (await page.locator(".mobile-nav").boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(nav.y);
});
