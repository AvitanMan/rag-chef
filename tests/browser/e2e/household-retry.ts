import { expect, test } from "@playwright/test";
import type { KitchenCommand } from "../../../app/lib/kitchen-commands";
import type { KitchenCommandResult } from "../../../app/lib/kitchen-command-types";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import { householdDate } from "../../../app/lib/private-storage";
import { createKitchen, document, emptyState, navigate, save } from "./hosted-kitchen";
import { isKitchenWrite } from "./kitchen-requests";

test.describe("shared purchase recovery", () => {
  test.skip(process.env.RAG_CHEF_HOSTED_TEST !== "1", "Requires disposable hosted identities and signed sessions.");

  test("retrying a bag of rice in the same tab confirms once without a premature Bought receipt", async ({ page, context }, info) => {
    const home = await createKitchen(context, `owner-purchase-retry-${info.project.name}`);
    const date = householdDate("UTC");
    const meal = createPlannedMeal(date, { id: "rice-dinner", title: "Shared rice dinner", image: null,
      category: "Dinner", cuisine: "", tags: [], ingredients: [{ name: "rice", measure: "300 g" }],
      instructions: ["Cook the rice."], source: { name: "Synthetic", url: "https://example.invalid/" }, sourceUrl: "https://example.invalid/rice" });
    const original = { id: "shared-rice", name: "rice", measure: "200 g" };
    await save(context.request, home.headers, { ...emptyState(), pantry: [original], meals: { [date]: meal } });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const saveStatus = page.locator(".save-indicator");
    const status = page.getByRole("region", { name: "Purchase status" });
    const bought = page.getByRole("region", { name: "Bought items", exact: true });
    const apply = page.getByRole("button", { name: /^(Apply|Confirm pantry additions|Add bought items to pantry)$/i });
    const added = page.getByText(/^Added (?:rice to Pantry|1 bag of rice to Pantry)/i);

    async function expectPendingRow() {
      await expect(status.getByRole("heading", { name: "Purchase pending" })).toBeVisible();
      await expect(status).toContainText("1 bag");
      await expect(bought.getByRole("checkbox", { name: "Bought rice 100 g" })).toBeChecked();
      await expect(bought).toContainText("Purchase pending");
      await expect(bought.getByText(/^Already added to pantry/)).toHaveCount(0);
      await expect(bought.getByRole("button", { name: /Record another purchase|Need to buy again/ })).toHaveCount(0);
      await expect(page.getByText(/^Added to pantry:/)).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Undo/, includeHidden: true })).toHaveCount(0);
      await expect(added).toHaveCount(0);
      await expect(apply).toHaveCount(0);
    }

    await page.goto("/");
    await navigate(page, "Shopping");
    await page.getByRole("checkbox", { name: "Bought rice 100 g", exact: true }).click();
    await button("Add bought items to pantry").click();
    const amount = page.getByRole("textbox", { name: "Amount bought rice" });
    await expect(amount).toHaveValue("100 g");
    await amount.fill("1 bag");
    await expect(saveStatus).toHaveText("Saved");
    const checked = await document(context.request);
    expect(checked.state?.pantry).toEqual([original]);

    // Commit in Kitchen but lose the first acknowledgement on the way to this tab.
    const attempts: KitchenCommand[] = [], receipts: KitchenCommandResult[] = [];
    const replay = Promise.withResolvers<void>();
    await page.route("**/api/kitchen**", async route => {
      if (!isKitchenWrite(route.request())) return route.continue();
      attempts.push(route.request().postDataJSON());
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      receipts.push(await response.json());
      if (attempts.length === 1) return route.abort("failed");
      await replay.promise;
      return route.fulfill({ response });
    });
    await button("Confirm pantry additions").click();
    await expect(saveStatus).toHaveText("Offline");
    // A bag cannot cover a weight, so the original checked row remains in Bought.
    await page.getByText("Bought (1)", { exact: true }).click();
    await expectPendingRow();
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ type: "RecordPurchase", expectedRevision: checked.revision,
      drafts: [{ name: "rice", measure: "1 bag" }] });
    const committed = await document(context.request);
    expect(committed.revision).toBe(checked.revision + 1);
    expect(receipts[0]).toEqual({ commandId: attempts[0].commandId, applied: true, replayed: false, document: committed });
    expect(committed.state?.pantry).toMatchObject([original, { name: "rice", measure: "1 bag" }]);
    expect(committed.state?.shoppingPurchases).toMatchObject([{ id: attempts[0].commandId, items: [{ pantry: committed.state!.pantry[1] }] }]);

    try {
      await status.getByRole("button", { name: "Retry save", exact: true }).click();
      await expect.poll(() => receipts.length).toBe(2);
      await expect(saveStatus).toHaveText("Saving…");
      await expectPendingRow();
      await expect(button("Retry save")).toHaveCount(0);
    } finally { replay.resolve(); }
    await expect(saveStatus).toHaveText("Saved");
    await expect(status.getByRole("heading", { name: "Purchase confirmed" })).toBeVisible();
    await expect(status).toContainText("1 bag");
    await expect(status).not.toContainText("Now in Pantry");
    await expect(button("Retry save")).toHaveCount(0);
    await expect(apply).toHaveCount(0);
    await expect(added).toHaveCount(0);
    await expect(bought).not.toContainText("Purchase pending");
    await expect(button("Record another purchase rice")).toBeVisible();
    await button("Dismiss purchase status").click();
    await expect(status).toHaveCount(0);
    await expect(added).toHaveCount(0);
    await expect(apply).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(receipts[1]).toEqual({ ...receipts[0], replayed: true });
    expect(await document(context.request)).toEqual(committed);
  });
});
