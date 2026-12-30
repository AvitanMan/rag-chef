import { expect, test } from "@playwright/test";
import { isKitchenWrite } from "./kitchen-requests";
import { openPantryAdd } from "./pantry-helpers";
import { navigate, readAfterSave } from "./pending-kitchen-outbox";

const dinner = "Spinach Tomato Pasta";
const startingStock = [
  { name: "pasta", measure: "200 g" },
  { name: "spinach", measure: "40 g" },
  { name: "canned chopped tomatoes", measure: "400 g" },
  { name: "olive oil", measure: "15 ml" },
  { name: "garlic", measure: "2 cloves" },
  { name: "water", measure: "2000 ml" },
];

test("a fresh kitchen shows the same shortage for tonight and the week, records a purchase and opens cooking", async ({ page, request }, info) => {
  const modelURL = process.env.RAG_CHEF_TEST_MODEL_URL;
  if (!modelURL || new URL(modelURL).hostname !== "127.0.0.1") throw new Error("Use pnpm test:first-dinner.");
  const model = `${modelURL}/__test/control`;
  expect((await request.post(model, { data: { unavailable: true } })).ok()).toBeTruthy();
  expect((await (await request.get("/api/recipes/catalog")).json()).recipes).toEqual([]);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const capture = (step: string) => page.screenshot({ path: info.outputPath(`${step}.png`), scale: "css", animations: "disabled" });

  await page.goto("/");
  await expect(button("Load starter recipes")).toBeVisible();
  const empty = await readAfterSave(page, request);
  expect(empty.state.pantry).toEqual([]);
  expect(empty.state.meals).toEqual({});
  const writes: string[] = [];
  page.on("request", req => {
    if (isKitchenWrite(req)) writes.push(req.postDataJSON().type ?? "snapshot");
  });
  await capture("01-empty");
  await button("Load starter recipes").click();
  await expect(page.locator(".recipe-card").first()).toBeVisible();
  expect(await readAfterSave(page, request)).toEqual(empty);

  await navigate(page, "Pantry");
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient" })
    .fill(startingStock.map(({ name, measure }) => `${measure} ${name}`).join("\n"));
  await button("Add to pantry").click();
  const review = page.getByRole("dialog", { name: "Review pantry ingredients" });
  await expect(review).toBeVisible();
  await capture("02-review");
  expect(await readAfterSave(page, request)).toEqual(empty);
  await review.getByRole("button", { name: "Confirm ingredients" }).click();
  const stocked = await readAfterSave(page, request);
  expect(stocked.state.pantry).toMatchObject(startingStock);
  await expect(button("Use pasta tonight")).toContainText("200 g");
  await expect(button("Use spinach tonight")).toContainText("40 g");
  async function showStock() {
    // Let Pantry restore focus to the most recently added row before scrolling up.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await page.getByRole("region", { name: "Ingredients for tonight" })
      .evaluate(region => region.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(button("Use spinach tonight")).toBeInViewport({ ratio: 1 });
  }
  await showStock();
  await capture("03-pantry");

  await navigate(page, "Recipes");
  await button(`Choose for tonight: ${dinner}`).click();
  const chosen = page.getByRole("region", { name: "Chosen dinner" });
  await expect(chosen).toContainText("2 servings");
  const needs = chosen.getByRole("region", { name: "Dinner shopping needs" });
  await expect(needs).toContainText("5 covered, 1 partial, 0 missing, 0 need review");
  await expect(needs.getByRole("listitem")).toHaveText(["spinach: 60 g"]);
  const planned = await readAfterSave(page, request);
  expect(planned.state.pantry).toEqual(stocked.state.pantry);
  expect(Object.values(planned.state.meals)).toMatchObject([{ title: dinner, servings: 2 }]);
  await capture("04-dinner");

  await button("Recipe details").click();
  const amounts = page.getByRole("region", { name: "Planned dinner ingredients" });
  await expect(amounts.getByRole("listitem").filter({ hasText: "pasta" })).toContainText("200 g");
  await expect(amounts.getByRole("listitem").filter({ hasText: "spinach" })).toContainText("100 g");
  await amounts.getByRole("listitem").nth(1).evaluate(row => row.scrollIntoView({ block: "center", behavior: "instant" }));
  await capture("05-amounts");
  await button("Close recipe").click();

  const toBuy = page.getByRole("region", { name: "To buy" });
  const spinach = toBuy.getByRole("checkbox", { name: "Bought spinach 60 g", exact: true });
  async function expectShortage(scope: string) {
    await expect(button(scope)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: "1 item left", exact: true })).toBeVisible();
    await expect(spinach).toBeVisible();
    await expect(spinach).not.toBeChecked();
    await expect(toBuy.getByText("60 g", { exact: true })).toBeVisible();
  }
  await button("Shop for this dinner").click();
  await expectShortage("For this dinner");
  await capture("06-shopping");
  await button("Back to dinner").click();
  await expect(needs.getByRole("listitem")).toHaveText(["spinach: 60 g"]);
  await button("Shop for this dinner").click();
  await button("Whole week").click();
  await expectShortage("Whole week");
  await toBuy.getByText("See calculation", { exact: true }).click();
  await expect(toBuy.getByText("Plan: 100 g. Pantry: 40 g", { exact: true })).toBeVisible();
  await capture("07-week");
  expect(await readAfterSave(page, request)).toEqual(planned);
  expect(writes).toEqual(["AddPantryBatches", "PlaceDinner"]);

  // Checking moves this row out of To buy. Verify the new state after the click.
  await spinach.click();
  await expect(button("Undo checking spinach")).toBeVisible();
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeVisible();
  const checked = await readAfterSave(page, request);
  expect(Object.values(checked.state.shoppingChecked)).toEqual([true]);
  expect(checked.state.pantry).toEqual(stocked.state.pantry);
  expect(checked.state.shoppingPurchases ?? []).toEqual([]);
  await capture("08-checked");

  await button("Add bought items to pantry").click();
  const purchase = page.getByRole("dialog", { name: "Add bought items to pantry" });
  await expect(purchase.getByRole("textbox", { name: "Amount bought spinach" })).toHaveValue("60 g");
  await capture("09-purchase-review");
  expect(await readAfterSave(page, request)).toEqual(checked);
  expect(writes).toEqual(["AddPantryBatches", "PlaceDinner", "SetShoppingBought"]);
  await purchase.getByRole("button", { name: "Confirm pantry additions" }).click();
  await expect(page.getByText("Added 60 g of spinach to Pantry.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "0 items left", exact: true })).toBeVisible();
  const purchased = await readAfterSave(page, request);
  const batch = purchased.state.pantry.at(-1);
  expect(batch).toMatchObject({ name: "spinach", measure: "60 g" });
  expect(purchased.state.pantry).toEqual([...stocked.state.pantry, batch]);
  expect(purchased.state.shoppingPurchases).toMatchObject([{ items: [{ pantry: batch }] }]);
  expect(purchased.state.meals).toEqual(planned.state.meals);
  await capture("10-confirmed");

  await navigate(page, "Pantry");
  await expect(button("Use spinach tonight")).toContainText("100 g");
  await showStock();
  await capture("11-stock");
  await button("Details for spinach").click();
  const details = page.getByRole("dialog", { name: "Details for spinach" });
  await expect(details.getByRole("region", { name: "Batch 1: spinach" })).toContainText("40 g");
  await expect(details.getByRole("region", { name: "Batch 2: spinach" })).toContainText("60 g");
  await details.getByRole("button", { name: "Close", exact: true }).click();
  await navigate(page, "Chef");
  await expect(needs).toContainText("6 covered, 0 partial, 0 missing, 0 need review");
  await button("Cook dinner").click();
  const cooking = page.getByRole("dialog", { name: `Cooking ${dinner}` });
  await expect(cooking.getByText("Step 1", { exact: true })).toBeVisible();
  await expect(cooking.getByText("Peel and finely chop the garlic. Wash the spinach.", { exact: true })).toBeVisible();
  await capture("12-cooking");
  expect(await readAfterSave(page, request)).toEqual(purchased);
  expect(writes).toEqual(["AddPantryBatches", "PlaceDinner", "SetShoppingBought", "RecordPurchase"]);
  expect((await (await request.get(model)).json()).calls).toEqual([]);
});
