import { test, expect, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { isKitchenWrite } from "./kitchen-requests";
import { navigate, saved, readAfterSave } from "./pending-kitchen-outbox";

const today = "2026-10-22", friday = "2026-10-23";
const inputName = "Servings Thu, Oct 22";
const reviewName = "Review portions for Tomato Rice";
const saveButton = (page: Page) => page.getByRole("button", { name: "Save portions", exact: true });

async function submit(page: Page) {
  // The revision check is asynchronous and the indicator can still show the previous save.
  const written = page.waitForResponse(response => isKitchenWrite(response.request()));
  await saveButton(page).click();
  expect((await written).ok()).toBe(true);
}

async function fixture(request: APIRequestContext, useBatches = false) {
  const catalog: Recipe[] = (await (await request.get("/api/recipes/catalog")).json()).recipes;
  const rice = { ...catalog.find(r => r.title === "Tomato Rice")! };
  const salmon = catalog.find(r => r.title === "Salmon Bowl")!;
  if (useBatches) delete rice.servings;
  const state: KitchenState = {
    schemaVersion: 2, shoppingChecked: {}, migratedLegacy: true,
    pantry: [{ id: "rice", name: "rice", measure: "300 g" }, { id: "tomato", name: "tomato", measure: "4" },
      { id: "fish", name: "salmon", measure: "200 g" }],
    meals: { [today]: createPlannedMeal(today, rice), [friday]: createPlannedMeal(friday, salmon) },
  };
  const { revision } = await saved(request);
  const response = await request.put("/api/kitchen", { data: { revision, state } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return saved(request);
}
async function openPlan(page: Page) {
  await page.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  await page.goto("/");
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await navigate(page, "Plan");
  await expect(page.locator("#dinner-" + today)).toContainText("Tomato Rice");
}
function watch(page: Page) {
  const writes: string[] = [];
  page.on("request", req => { if (isKitchenWrite(req)) writes.push(req.postData() ?? ""); });
  return writes;
}
async function capture(page: Page, info: TestInfo, name: string) {
  const section = page.getByRole("region", { name: reviewName });
  await section.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  expect(await section.evaluate(node => node.scrollWidth <= node.clientWidth && document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(name + ".png"), animations: "disabled", scale: "css" });
}
test.beforeEach(async ({ baseURL }) => {
  expect(["127.0.0.1", "localhost"]).toContain(new URL(baseURL!).hostname);
  expect(new URL(baseURL!).port).not.toBe("3000");
});

test("Plan previews Friday's rice coverage, cancels to the field and saves once to Shopping", async ({ page, request }, info) => {
  const before = await fixture(request);
  await openPlan(page);
  expect(page.viewportSize()!.width).toBe(info.project.name === "mobile" ? 390 : 1280);
  const writes = watch(page);
  const field = page.getByRole("spinbutton", { name: inputName, exact: true });
  const review = page.getByRole("region", { name: reviewName });
  await field.fill("1");
  await expect(review).toContainText("Weekly Shopping");
  await expect(review).toContainText("Fri, Oct 23 · Salmon Bowl");
  await expect(review.getByRole("listitem")).toHaveText(["rice · 100 g → 0 g", "rice · 100 g → 0 g · Now covered"]);
  await capture(page, info, "portion-change");
  const cancel = review.getByRole("button", { name: "Cancel" });
  await field.press("Tab");
  await expect(cancel).toBeFocused();
  await cancel.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("2");
  await expect(review).toHaveCount(0);
  expect(await saved(request)).toEqual(before);
  expect(writes).toHaveLength(0);
  await navigate(page, "Shopping");
  await expect(page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true })).toBeVisible();
  await navigate(page, "Plan");
  await field.fill("1");
  await submit(page);
  const result = await readAfterSave(page, request);
  expect(result.revision).toBe(before.revision + 1);
  expect(writes).toHaveLength(1);
  expect(result.state.meals[today].servings).toBe(1);
  expect(result.state.meals[friday]).toEqual(before.state!.meals[friday]);
  expect(result.state.pantry).toEqual(before.state!.pantry);
  await expect(review).toHaveCount(0);
  await navigate(page, "Shopping");
  await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
  await navigate(page, "Plan");
  await expect(field).toHaveValue("1");
});

test("a second tab changes the same dinner and the first tab must review the new weekly amounts", async ({ page, request }, info) => {
  await fixture(request);
  const other = await page.context().newPage();
  await openPlan(other);
  await openPlan(page);
  const writes = watch(page);
  const draft = page.getByLabel(inputName, { exact: true });
  await draft.fill("1");
  await other.getByLabel(inputName, { exact: true }).fill("3");
  await submit(other);
  const latest = await readAfterSave(other, request);
  expect(latest.state.meals[today].servings).toBe(3);
  const review = page.getByRole("region", { name: reviewName });
  // Bring the first tab back into use even if storage has already refreshed it.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(review.getByRole("alert")).toContainText("saved week changed");
  await expect(saveButton(page)).toHaveCount(0);
  await expect(draft).toHaveValue("1");
  await review.getByRole("button", { name: "Review updated week" }).click();
  await expect(draft).toBeFocused();
  await expect(review).toContainText("Servings 3 → 1");
  await expect(review).toContainText("rice · 200 g → 0 g");
  await capture(page, info, "fresh-review");
  expect(await saved(request)).toEqual(latest);
  expect(writes).toHaveLength(0);
  await submit(page);
  const result = await readAfterSave(page, request);
  expect(result.revision).toBe(latest.revision + 1);
  expect(result.state.meals[today].servings).toBe(1);
  expect(writes).toHaveLength(1);
  await navigate(page, "Shopping");
  await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
  await other.close();
});

test("batches respect quarter steps and a larger batch exposes the additional shortage", async ({ page, request }) => {
  const before = await fixture(request, true);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: "dark" });
  await openPlan(page);
  const field = page.getByRole("spinbutton", { name: "Batches Thu, Oct 22", exact: true });
  await field.fill("0.1");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(saveButton(page)).toHaveCount(0);
  await field.fill("1.5");
  const review = page.getByRole("region", { name: reviewName });
  await expect(review).toContainText("rice · 100 g → 200 g");
  await expect(review).toContainText("100 g more needed");
  await field.press("Escape");
  await expect(field).toHaveValue("1");
  expect(await saved(request)).toEqual(before);
  await field.fill("0.5");
  await expect(review).toContainText("Now covered");
  await submit(page);
  expect((await readAfterSave(page, request)).state.meals[today].batches).toBe(0.5);
});

test("two concurrent portion confirmations cannot use the same stock twice", async ({ page, request }) => {
  const before = await fixture(request);
  await openPlan(page);
  const writes = watch(page);
  await page.getByLabel(inputName, { exact: true }).fill("1");
  await page.getByLabel("Servings Fri, Oct 23", { exact: true }).fill("1");
  const reviews = page.getByRole("region", { name: /^Review portions for/ });
  await expect(reviews).toHaveCount(2);
  // Both checks see the same revision before either write can reach the server.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/kitchen", async route => {
    await gate;
    await route.fulfill({ json: before });
  }, { times: 2 });
  for (const review of await reviews.all()) {
    await review.getByRole("button", { name: "Save portions" }).click();
    await expect(review.getByRole("button", { name: "Checking…" })).toBeDisabled();
  }
  release();
  await expect(reviews).toHaveCount(1);
  await expect(reviews.getByRole("alert")).toContainText("saved week changed");
  const result = await readAfterSave(page, request);
  expect(result.revision).toBe(before.revision + 1);
  expect([result.state.meals[today].servings, result.state.meals[friday].servings].sort()).toEqual([1, 2]);
  expect(writes).toHaveLength(1);
  await reviews.getByRole("button", { name: "Review updated week" }).click();
  await expect(reviews).toContainText("No change to the weekly list.");
});

test("Cancel stops an in-flight save but switching to Shopping after confirmation keeps it", async ({ page, request }) => {
  const before = await fixture(request);
  await openPlan(page);
  const writes = watch(page);
  const field = page.getByLabel(inputName, { exact: true });
  for (const cancel of [true, false]) {
    await field.fill("1");
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/kitchen", async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    const checking = page.waitForRequest(r => r.url().endsWith("/api/kitchen") && r.method() === "GET");
    await saveButton(page).click();
    await checking;
    if (cancel) {
      await page.getByRole("region", { name: reviewName }).getByRole("button", { name: "Cancel" }).click();
      release();
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("2");
      expect(await saved(request)).toEqual(before);
      expect(writes).toHaveLength(0);
    } else {
      await navigate(page, "Shopping");
      const written = page.waitForResponse(r => isKitchenWrite(r.request()));
      release();
      expect((await written).ok()).toBe(true);
      await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
      expect((await readAfterSave(page, request)).revision).toBe(before.revision + 1);
      expect(writes).toHaveLength(1);
    }
  }
});

test("offline confirmation requires an explicit local save and syncs once when reconnected", async ({ page, request, context }) => {
  const before = await fixture(request);
  await openPlan(page);
  await page.getByLabel(inputName, { exact: true }).fill("1");
  await context.setOffline(true);
  await saveButton(page).click();
  await expect(page.getByRole("region", { name: reviewName }).getByRole("alert")).toContainText("You're offline");
  expect(await saved(request)).toEqual(before);
  await page.getByRole("button", { name: "Save offline" }).click();
  await expect(page.locator(".save-indicator")).toHaveText("Offline");
  await navigate(page, "Shopping");
  await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
  expect(await saved(request)).toEqual(before);
  const writes = watch(page);
  await context.setOffline(false);
  const result = await readAfterSave(page, request);
  expect(result.state.meals[today].servings).toBe(1);
  expect(result.revision).toBe(before.revision + 1);
  expect(writes).toHaveLength(1);
});
