import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { isKitchenWrite } from "./kitchen-requests";
import { navigate, readAfterSave, saved } from "./pending-kitchen-outbox";

const today = "2026-10-22";
const friday = "2026-10-23";
const chosen = (page: Page) => page.getByRole("region", { name: "Chosen dinner", exact: true });

async function seed(page: Page, request: APIRequestContext, { nextDay = friday, extraDinner = false } = {}) {
  await page.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  const { revision } = await saved(request);
  const { recipes } = await (await request.get("/api/recipes/catalog")).json() as { recipes: Recipe[] };
  const tomato = recipes.find(recipe => recipe.id === "fixture-tomato-rice")!;
  const salmon = recipes.find(recipe => recipe.id === "fixture-fish-bowl")!;
  const state: KitchenState = {
    schemaVersion: 2, migratedLegacy: true, shoppingChecked: {},
    pantry: [{ id: "rice", name: "rice", measure: "300 g" }, { id: "tomato", name: "tomato", measure: "2" },
      { id: "salmon", name: "salmon", measure: "200 g" }],
    meals: { [today]: createPlannedMeal(today, tomato), [nextDay]: createPlannedMeal(nextDay, salmon) },
  };
  if (extraDinner) state.meals["2026-10-24"] = createPlannedMeal("2026-10-24", tomato);
  const result = await request.put("/api/kitchen", { data: { state, revision } });
  expect(result.ok(), await result.text()).toBeTruthy();
  await page.goto("/");
  await expect(chosen(page).getByRole("heading", { name: tomato.title, exact: true })).toBeVisible();
  return readAfterSave(page, request);
}

async function finish(page: Page, deduct: boolean) {
  await chosen(page).getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking Tomato Rice" });
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: "Finish cooking" }).click();
  const choice = cooking.getByRole("checkbox", { name: "Deduct pantry amounts" });
  await expect(choice).not.toBeChecked();
  if (deduct) await choice.check();
  await cooking.getByRole("button", { name: "Mark dinner cooked" }).press("Enter");
  await expect(cooking).toHaveCount(0);
  await expect(chosen(page).getByRole("heading", { name: "Tomato Rice", exact: true })).toBeFocused();
}

test("a failed dinner save has no success receipt and opening the saved receipt writes nothing", async ({ page, request }) => {
  const before = await seed(page, request);
  const writes: string[] = [];
  page.on("request", r => { if (isKitchenWrite(r)) writes.push(r.postData()!); });
  await page.route("**/api/kitchen/commands", route =>
    route.fulfill({ status: 503, json: { error: { message: "Unavailable" } } }), { times: 1 });
  await finish(page, true);
  await expect(page.locator(".save-indicator")).toHaveText("Save failed");
  const card = chosen(page);
  await expect(card).not.toContainText("Your shopping list is up to date");
  await expect(card.getByText(/Pantry changes/)).toHaveCount(0);
  await expect(card.getByRole("region", { name: "Next dinner" })).toHaveCount(0);
  expect(await saved(request)).toEqual(before);
  expect(writes).toHaveLength(1);
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  const result = await readAfterSave(page, request);
  expect(result.revision).toBe(before.revision + 1);
  expect(result.state.pantry.find(item => item.id === "rice")?.measure).toBe("100 g");
  const summary = card.locator("summary").filter({ hasText: "Pantry changes" });
  await summary.press("Enter");
  await expect(card.getByRole("list", { name: "Recorded pantry changes" })).toContainText("Used 200 g. 100 g left after cooking.");
  await summary.click();
  expect(writes).toEqual([writes[0], writes[0]]);
  expect(await saved(request)).toEqual(result);
});

const nextDinner = (page: Page) => chosen(page).getByRole("region", { name: "Next dinner" });
const shop = (page: Page) => nextDinner(page).getByRole("button", { name: "Shop for Salmon Bowl" });
const context = (page: Page) => page.getByRole("region", { name: "Dinner shopping context" });

async function capture(page: Page, info: TestInfo, name: string) {
  const card = nextDinner(page);
  await chosen(page).evaluate(node => node.scrollIntoView({ behavior: "instant", block: "start" }));
  expect(await card.evaluate(node => node.scrollWidth <= node.clientWidth && document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(name + ".png"), scale: "css", animations: "disabled" });
}

test("the saved receipt opens Friday’s rice, returns focus and recalculates after a purchase and Undo", async ({ page, request }, info) => {
  const before = await seed(page, request);
  await finish(page, true);
  const after = await readAfterSave(page, request);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state.pantry.find(stock => stock.id === "rice")?.measure).toBe("100 g");
  const next = nextDinner(page);
  const heading = next.getByRole("heading", { name: "Salmon Bowl · Fri, Oct 23" });
  await expect(heading).toBeVisible();
  await expect(next).toContainText(/In Pantry now.*rice 100 g/);
  await expect(next).toContainText("rice · 100 g still needed");
  await expect(next).toContainText("Weekly total · rice 100 g to buy");
  await capture(page, info, "next-dinner");
  const writes: string[] = [];
  page.on("request", r => { if (isKitchenWrite(r)) writes.push(r.postData()!); });
  await shop(page).press("Enter");
  const title = context(page).getByRole("heading", { name: "Salmon Bowl", exact: true });
  await expect(title).toBeFocused();
  await expect(context(page)).toContainText("Fri, Oct 23");
  await expect(context(page)).toContainText("Amounts are weekly totals");
  const rice = page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true });
  await expect(rice).toBeVisible();
  await expect(page.locator(".shopping-item")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("receipt-shopping.png"), scale: "css", animations: "disabled" });
  await page.goBack();
  await expect(shop(page)).toBeFocused();
  await expect(shop(page)).toBeInViewport();
  await page.goForward();
  await expect(title).toBeFocused();
  await context(page).getByRole("button", { name: "Back to receipt" }).click();
  await expect(shop(page)).toBeFocused();
  await expect(shop(page)).toBeInViewport();
  await shop(page).click();
  await expect(title).toBeFocused();
  expect(writes).toHaveLength(0);
  expect(await saved(request)).toEqual(after);

  // Checking moves the row into the collapsed Bought list.
  await rice.click();
  await expect(page.getByText("1 bought item to review", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add bought items to pantry" }).click();
  const dialog = page.getByRole("dialog", { name: "Add bought items to pantry" });
  await expect(dialog.getByRole("textbox", { name: "Amount bought rice" })).toHaveValue("100 g");
  await dialog.getByRole("button", { name: "Confirm pantry additions" }).click();
  await expect(dialog).toHaveCount(0);
  const bought = await readAfterSave(page, request);
  expect(bought.state.shoppingPurchases).toHaveLength(1);
  await context(page).getByRole("button", { name: "Back to receipt" }).press("Enter");
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(next).toContainText("Covered by the pantry.");
  await expect(next).toContainText(/In Pantry now.*rice 200 g/);
  await expect(shop(page)).toHaveCount(0);
  await capture(page, info, "receipt-covered");
  expect(await saved(request)).toEqual(bought);
  await chosen(page).getByRole("button", { name: "Undo cooked" }).click();
  await expect(next).toHaveCount(0);
  const undone = await readAfterSave(page, request);
  expect(undone.state.meals[today].status).toBe("planned");
  expect(undone.state.pantry.find(stock => stock.id === "rice")?.measure).toBe("300 g");
  expect(undone.state.shoppingPurchases).toEqual(bought.state.shoppingPurchases);
  expect(undone.state.pantry).toContainEqual(bought.state.shoppingPurchases![0].items[0].pantry);
  await chosen(page).getByRole("button", { name: "Shop for this dinner" }).click();
  await expect(context(page)).toContainText("Tomato Rice");
  await expect(page.locator(".shopping-item")).toHaveCount(0);
});

test("skipping deductions preserves the whole balance and adds no shopping prompt", async ({ page, request }) => {
  const before = await seed(page, request);
  await finish(page, false);
  const after = await readAfterSave(page, request);
  expect(after.state.pantry).toEqual(before.state.pantry);
  await expect(nextDinner(page)).toContainText(/In Pantry now.*rice 300 g/);
  await expect(nextDinner(page)).toContainText("Covered by the pantry.");
  await expect(shop(page)).toHaveCount(0);
  await chosen(page).getByRole("button", { name: "Weekly shopping" }).click();
  await expect(page.getByText("No remaining shopping for these dinners.", { exact: true })).toBeVisible();
  expect(await saved(request)).toEqual(after);
});

test("Friday’s own 100 g is distinct from the shared 300 g weekly total", async ({ page, request }, info) => {
  await seed(page, request, { extraDinner: true });
  await finish(page, true);
  const after = await readAfterSave(page, request);
  await expect(nextDinner(page)).toContainText("rice · 100 g still needed");
  await expect(nextDinner(page)).toContainText("Weekly total · rice 300 g to buy");
  await capture(page, info, "receipt-shared");
  await shop(page).click();
  await expect(page.locator(".shopping-item")).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "Bought rice 300 g", exact: true })).toBeVisible();
  await expect(page.locator(".shopping-item")).toContainText(/Shared weekly total.*Oct 23.*Oct 24/);
  expect(await saved(request)).toEqual(after);
});

test("a Plan completion opens the next week and Back returns to the original dinner", async ({ page, request }) => {
  await seed(page, request, { nextDay: "2026-10-26" });
  await navigate(page, "Plan");
  const card = page.locator("#dinner-" + today);
  await card.getByText("More options", { exact: true }).click();
  await card.getByRole("button", { name: "Mark cooked without cooking mode" }).click();
  const review = page.getByRole("dialog", { name: "Complete dinner" });
  await review.getByRole("checkbox", { name: "Deduct pantry amounts" }).check();
  await review.getByRole("button", { name: "Mark dinner cooked" }).click();
  await expect(nextDinner(page)).toContainText("Mon, Oct 26");
  const after = await readAfterSave(page, request);
  await shop(page).click();
  await expect(context(page)).toContainText("Mon, Oct 26");
  await expect(page.getByRole("checkbox", { name: "Bought rice 100 g" })).toBeVisible();
  await page.goBack();
  await expect(shop(page)).toBeFocused();
  await expect(shop(page)).toBeInViewport();
  await page.getByRole("button", { name: "Back to plan", exact: true }).click();
  await expect(card).toBeFocused();
  await expect(card).toContainText("Cooked");
  expect(await saved(request)).toEqual(after);
});

test("Shopping drops a stale return link when another tab undoes the dinner", async ({ page, request }) => {
  await seed(page, request);
  await finish(page, true);
  await shop(page).click();
  const back = context(page).getByRole("button", { name: "Back to receipt" });
  await expect(back).toBeVisible();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await context(page).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

  const other = await page.context().newPage();
  await other.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  await other.goto("/");
  await chosen(other).getByRole("button", { name: "Undo cooked" }).click();
  const changed = await readAfterSave(other, request);
  expect(changed.state.meals[today].status).toBe("planned");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(back).toHaveCount(0);
  await context(page).getByRole("button", { name: "Back to dinner" }).click();
  await expect(chosen(page).getByRole("heading", { name: "Salmon Bowl", exact: true })).toBeFocused();
  await expect(nextDinner(page)).toHaveCount(0);
  expect(await saved(request)).toEqual(changed);
  await other.close();
});
