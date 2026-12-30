import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { isKitchenWrite } from "./kitchen-requests";
import { readAfterSave, saved } from "./pending-kitchen-outbox";

const today = "2026-10-22";
const friday = "2026-10-23";
const chosen = (page: Page) => page.getByRole("region", { name: "Chosen dinner", exact: true });

async function seed(page: Page, request: APIRequestContext) {
  await page.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  const { revision } = await saved(request);
  const { recipes } = await (await request.get("/api/recipes/catalog")).json() as { recipes: Recipe[] };
  const tomato = recipes.find(recipe => recipe.id === "fixture-tomato-rice")!;
  const salmon = recipes.find(recipe => recipe.id === "fixture-fish-bowl")!;
  const state: KitchenState = {
    schemaVersion: 2, migratedLegacy: true, shoppingChecked: {},
    pantry: [{ id: "rice", name: "rice", measure: "300 g" }, { id: "tomato", name: "tomato", measure: "2" },
      { id: "salmon", name: "salmon", measure: "200 g" }],
    meals: { [today]: createPlannedMeal(today, tomato), [friday]: createPlannedMeal(friday, salmon) },
  };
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
