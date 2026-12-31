import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { KitchenCommand } from "../../../app/lib/kitchen-commands";
import type { KitchenCommandResult } from "../../../app/lib/kitchen-command-types";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import { householdDate } from "../../../app/lib/private-storage";
import { baseURL, createKitchen, document, emptyState, joinKitchen, navigate, pantry, save } from "./hosted-kitchen";
import { isKitchenWrite } from "./kitchen-requests";
import { showPantryBatches } from "./pantry-helpers";

const rice = (page: Page) => page.getByRole("button", { name: "Use rice tonight", exact: true });
const purchaseStatus = (page: Page) => page.getByRole("region", { name: "Purchase status", exact: true });

async function expectPending(page: Page) {
  const notice = purchaseStatus(page);
  await expect(notice.getByRole("heading", { name: "Purchase pending", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(notice).toContainText(/rice/i);
  await expect(notice).toContainText("100 g");
  await expect(page.getByText("Added 100 g of rice to Pantry.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Added to pantry: rice 100 g", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Purchase confirmed" })).toHaveCount(0);
  await expect(notice.getByRole("button", { name: /apply|confirm/i })).toHaveCount(0);
}

async function checkRecoveredStatus(page: Page, stocktake: boolean, info: TestInfo) {
  const notice = purchaseStatus(page);
  const heading = stocktake ? "Review pantry count" : "Purchase confirmed";
  // A locator screenshot would scroll a hidden status into view. Check the
  // unassisted arrival before interacting with the result or taking pictures.
  await expect(notice.getByRole("heading", { name: heading, exact: true })).toBeInViewport({ ratio: 1 });
  await expect(notice).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/Unsaved kitchens found/)).toHaveCount(0);
  await expect(notice).toContainText(/rice/i);
  await expect(notice).toContainText("100 g");
  await expect(notice).toContainText(stocktake ? "Now in Pantry 260 g" : "Now in Pantry 300 g");
  await expect(page.getByRole("button", { name: /^(Retry save|Apply|Confirm pantry additions|Add bought items to pantry)$/i })).toHaveCount(0);
  await expect(notice.getByRole("button", { name: /apply|confirm/i })).toHaveCount(0);
  if (stocktake) {
    const review = notice.getByRole("button", { name: "Review count", exact: true });
    await expect(review).toBeVisible();
    await notice.screenshot({ path: info.outputPath("purchase-review.png"), animations: "disabled", scale: "css" });
    await review.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Review pantry count", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/rice/i);
    await expect(dialog).toContainText("Bought 100 g");
    await expect(dialog).toContainText("Now in Pantry 260 g");
    await expect(dialog.getByRole("button", { name: /apply|confirm|retry/i })).toHaveCount(0);
    const close = dialog.getByRole("button", { name: "Close review", exact: true });
    await expect(close).toBeInViewport({ ratio: 1 });
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.screenshot({ path: info.outputPath("purchase-dialog.png"), animations: "disabled", scale: "css" });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(review).toBeFocused();
    await expect(review).toBeInViewport({ ratio: 1 });
    await review.press("Enter");
    await close.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(review).toBeFocused();
  } else {
    await notice.screenshot({ path: info.outputPath("purchase-confirmed.png"), animations: "disabled", scale: "css" });
  }
  await notice.getByRole("button", { name: "Dismiss purchase status", exact: true }).press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({ ratio: 1 });
}

async function countPurchasedBatch(member: Page, id: string) {
  await showPantryBatches(member);
  await member.locator(`#pantry-row-${id}`).getByRole("button", { name: "Edit batch rice" }).click();
  const editor = member.getByRole("dialog", { name: "Edit batch rice" });
  await editor.getByLabel("Amount on hand", { exact: true }).fill("60 g");
  const saved = member.waitForResponse(response => isKitchenWrite(response.request()) && response.ok());
  await editor.getByRole("button", { name: "Save batch correction" }).click();
  expect((await saved).request().postDataJSON()).toMatchObject({ type: "ReplacePantryBatch",
    snapshot: { id, measure: "100 g" }, replacement: { id, measure: "60 g" } });
  await expect(rice(member)).toContainText("260 g");
}

test.describe("shared purchase recovery", () => {
  test.skip(process.env.RAG_CHEF_HOSTED_TEST !== "1", "Requires disposable hosted identities and signed sessions.");

  for (const stocktake of [false, true]) test(stocktake
    ? "a newer member stocktake survives a lost response and a reload"
    : "a lost response and a reload add 100 g to 200 g exactly once", async ({ page, context, browser }, info) => {
    const scenario = `purchase-${stocktake ? "stocktake" : "lost"}-${info.project.name}`;
    const memberContext = await browser.newContext({ baseURL, viewport: page.viewportSize() });
    const otherContext = await browser.newContext({ baseURL, viewport: page.viewportSize() });
    try {
      const home = await createKitchen(context, `owner-${scenario}`);
      await joinKitchen(context, memberContext, `member-${scenario}`);
      const other = await createKitchen(otherContext, `other-${scenario}`);
      const unrelated = await save(otherContext.request, other.headers, { ...emptyState(),
        pantry: [{ id: "other-beans", name: "beans", measure: "2 kg" }] });
      const date = householdDate("UTC");
      const meal = createPlannedMeal(date, { id: "rice-dinner", title: "Shared rice dinner", image: null,
        category: "Dinner", cuisine: "", tags: [], ingredients: [{ name: "rice", measure: "300 g" }],
        instructions: ["Cook the rice."], source: { name: "Synthetic", url: "https://example.invalid/" }, sourceUrl: "https://example.invalid/rice" });
      const original = { id: "shared-rice", name: "rice", measure: "200 g" };
      await save(context.request, home.headers, { ...emptyState(), pantry: [original], meals: { [date]: meal } });
      const member = await memberContext.newPage();
      await pantry(member);
      await expect(rice(member)).toContainText("200 g");
      await page.goto("/");
      await navigate(page, "Shopping");
      await page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true }).click();
      await page.getByRole("button", { name: "Add bought items to pantry" }).click();
      await expect(page.getByRole("textbox", { name: "Amount bought rice" })).toHaveValue("100 g");
      await expect(page.locator(".save-indicator")).toHaveText("Saved");
      const checked = await document(context.request);
      expect(checked.state?.pantry).toEqual([original]);
      expect(checked.state?.shoppingPurchases ?? []).toEqual([]);

      // Let Kitchen commit first. The shopper never receives this first receipt.
      const attempts: KitchenCommand[] = [], receipts: KitchenCommandResult[] = [];
      const drop = Promise.withResolvers<void>();
      await page.route("**/api/kitchen**", async route => {
        if (!isKitchenWrite(route.request())) return route.continue();
        attempts.push(route.request().postDataJSON());
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        receipts.push(await response.json());
        if (attempts.length === 1) {
          await drop.promise;
          return route.abort("failed");
        }
        return route.fulfill({ response });
      });
      try {
        await page.getByRole("button", { name: "Confirm pantry additions" }).click();
        await expect.poll(() => receipts.length).toBe(1);
        await expectPending(page);
      } finally { drop.resolve(); }
      await expect(page.locator(".save-indicator")).toHaveText("Offline");
      await expectPending(page);
      await expect(purchaseStatus(page).getByRole("button", { name: "Retry save", exact: true })).toBeEnabled();
      await expect(page.getByRole("button", { name: "Retry save", exact: true })).toHaveCount(1);
      await expect(purchaseStatus(page)).toBeInViewport({ ratio: 1 });
      await purchaseStatus(page).screenshot({ path: info.outputPath("purchase-pending.png"), animations: "disabled", scale: "css" });
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ type: "RecordPurchase", expectedRevision: checked.revision,
        drafts: [{ name: "rice", measure: "100 g" }] });
      const committed = await document(memberContext.request);
      expect(committed.revision).toBe(checked.revision + 1);
      expect(receipts[0]).toEqual({ commandId: attempts[0].commandId, applied: true, replayed: false, document: committed });
      const batch = committed.state!.pantry[1];
      expect(batch).toMatchObject({ name: "rice", measure: "100 g" });
      expect(committed.state!.pantry).toEqual([original, batch]);
      expect(committed.state!.shoppingPurchases).toMatchObject([{ id: attempts[0].commandId, items: [{ pantry: batch }] }]);
      await member.reload();
      await navigate(member, "Pantry");
      await expect(rice(member)).toContainText("300 g");
      if (stocktake) await countPurchasedBatch(member, batch.id);
      const latest = await document(memberContext.request);
      expect(latest.revision).toBe(committed.revision + Number(stocktake));
      expect(latest.state!.shoppingPurchases).toEqual(committed.state!.shoppingPurchases);
      expect(latest.state!.pantry).toEqual([original, stocktake ? { ...batch, measure: "60 g" } : batch]);

      expect(attempts).toHaveLength(1);
      await page.reload();
      const status = page.locator(".save-indicator");
      await expect(status).toHaveText("Saved");
      await expect(status).toHaveAttribute("title", stocktake
        ? "Purchase saved. A newer pantry count needs review." : "Purchase saved in the shared kitchen.");
      await checkRecoveredStatus(page, stocktake, info);
      await member.reload();
      for (const viewer of [page, member]) {
        await navigate(viewer, "Pantry");
        await expect(rice(viewer)).toContainText(stocktake ? "260 g" : "300 g");
        await expect(viewer.locator(".save-indicator")).toHaveText("Saved");
        expect(await document(viewer.request)).toEqual(latest);
      }
      await expect(purchaseStatus(member)).toHaveCount(0);
      // A new page lifetime must not offer the settled purchase as a draft.
      await page.reload();
      await expect(status).toHaveText("Saved");
      await expect(purchaseStatus(page)).toHaveCount(0);
      await expect(page.getByText(/Unsaved kitchens found/)).toHaveCount(0);
      expect(attempts).toHaveLength(2);
      expect(attempts[1]).toEqual(attempts[0]);
      expect(receipts[1]).toEqual({ ...receipts[0], replayed: true });
      const outsider = await otherContext.newPage();
      await pantry(outsider);
      await expect(outsider.getByRole("button", { name: "Use beans tonight" })).toBeVisible();
      await expect(rice(outsider)).toHaveCount(0);
      await expect(purchaseStatus(outsider)).toHaveCount(0);
      expect(await document(otherContext.request)).toEqual(unrelated);
    } finally {
      await memberContext.close();
      await otherContext.close();
    }
  });
});
