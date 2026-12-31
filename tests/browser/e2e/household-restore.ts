import { isDeepStrictEqual } from "node:util";
import { expect, test, type Page } from "@playwright/test";
import { serializeKitchenBackup } from "../../../app/lib/kitchen-backup";
import { DEFAULT_COOKING_PROFILE, type KitchenState } from "../../../app/lib/kitchen-types";
import { baseURL, createKitchen, document, emptyState, headers, joinKitchen, save } from "./hosted-kitchen";
import { isKitchenWrite } from "./kitchen-requests";

const original: KitchenState = {
  ...emptyState(),
  pantry: [{ id: "old", name: "rice", measure: "120 g" }],
  cookingProfile: { ...DEFAULT_COOKING_PROFILE, allergies: ["milk"] },
};
const replacement = { ...emptyState(), pantry: [{ id: "new", name: "oats", measure: "85 g" }] };
const latest = { ...original, pantry: [{ ...original.pantry[0], measure: "50 g" }] };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const preview = (page: Page) => page.getByRole("region", { name: "Backup preview" });
const apply = (page: Page) => button(page, "Replace kitchen with backup");

async function openSettings(page: Page) {
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  if (!await button(page, "Export backup").isVisible()) await button(page, "Settings").click();
  await expect(button(page, "Export backup")).toBeVisible();
}
async function review(page: Page, name: string, revision: number) {
  await page.getByLabel("Restore backup file").setInputFiles({
    name: "sample.json", mimeType: "application/json", buffer: Buffer.from(serializeKitchenBackup(replacement)),
  });
  await expect(preview(page)).toContainText(`Restore to ${name} · Revision ${revision}`);
  await expect(preview(page)).toContainText("Allergies: milk");
  await expect(apply(page)).toBeDisabled();
  await preview(page).getByRole("checkbox").check();
  await expect(apply(page)).toBeEnabled();
}

const scenarios = {
  success: "keeps owner preferences and recovers the pre-restore snapshot",
  switch: "rejects a review from a different account without a write",
  revoke: "rejects a removed member without a write",
  offline: "requires another review after reconnecting",
  interrupted: "allows a fresh review when only the restore request is lost",
  stale: "rejects another tab’s newer revision before sending a write",
  race: "honors a stock correction racing the final write and never retries the restore",
};

test.describe("household restore", () => {
  test.skip(process.env.RAG_CHEF_HOSTED_TEST !== "1", "Use the disposable hosted runner.");
  for (const [scenario, title] of Object.entries(scenarios)) {
    test(title, async ({ browser, context, page }, info) => {
      const suffix = `restore-${scenario}-${info.project.name}`;
      const name = `owner-${suffix}`, member = `member-${suffix}`;
      const owner = await browser.newContext({ baseURL });
      try {
        const home = await createKitchen(owner, name);
        await joinKitchen(owner, context, member);
        const before = await save(owner.request, home.headers, original);
        await page.goto("/");
        await openSettings(page);
        await review(page, name, before.revision);
        let writes = 0, checks = 0;
        page.on("request", request => {
          if (isKitchenWrite(request)) writes++;
          if (new URL(request.url()).pathname === "/api/session") checks++;
        });
        let expected = before, other;
        if (scenario === "revoke") {
          const roster = await (await owner.request.get("/api/household")).json();
          const row = roster.members.find((row: { userId: string }) => row.userId === member);
          expect((await owner.request.delete(`/api/household/members/${row.id}`, { headers })).status()).toBe(200);
        } else if (scenario === "switch") {
          const changed = await createKitchen(context, `other-${suffix}`);
          other = await save(context.request, changed.headers, latest);
        } else if (scenario === "offline") {
          await context.setOffline(true);
        } else if (scenario === "stale") {
          expected = await save(owner.request, home.headers, latest);
        } else if (scenario === "interrupted") {
          await page.route("**/api/kitchen", route => route.request().method() === "PUT" ? route.abort() : route.continue());
        } else if (scenario === "race") {
          await page.route("**/api/kitchen", async route => {
            if (route.request().method() === "PUT") expected = await save(owner.request, home.headers, latest);
            await route.continue();
          });
        } else {
          await preview(page).screenshot({ path: info.outputPath("restore-review.png"), animations: "disabled", scale: "css" });
        }

        const result = scenario === "race" || scenario === "success"
          ? page.waitForResponse(response => isKitchenWrite(response.request())) : null;
        await apply(page).click();
        if (result) expect((await result).status()).toBe(scenario === "race" ? 409 : 200);
        await expect(preview(page)).toHaveCount(0);
        if (scenario === "success") {
          await expect(page.getByText(/Backup restored\. Find/)).toBeVisible();
          const restored = await document(owner.request);
          expect(restored.revision).toBe(before.revision + 1);
          expect(isDeepStrictEqual(restored.state, { ...replacement, cookingProfile: original.cookingProfile })).toBe(true);
          expect(writes).toBe(1);
          await page.getByText(/Unsaved kitchens found \(/).click();
          await button(page, "Recover this draft").click();
          await button(page, "Save this draft").click();
          await expect.poll(async () => isDeepStrictEqual((await document(owner.request)).state, before.state)).toBe(true);
          expect(writes).toBe(2);
        } else {
          if (scenario === "revoke" || scenario === "switch" || scenario === "offline") {
            await expect(page.getByText(name, { exact: false })).toHaveCount(0);
            if (scenario === "revoke") await expect(page.getByText(/An invitation is needed/)).toBeVisible();
            if (scenario === "switch") {
              await openSettings(page);
              await expect(page.getByText(`Household · other-${suffix}`)).toBeVisible();
              expect(isDeepStrictEqual(await document(context.request), other)).toBe(true);
            }
            if (scenario === "offline") {
              const retry = button(page, "Retry sign-in status");
              await expect(retry).toBeVisible();
              await page.screenshot({ path: info.outputPath("offline-gate.png"), animations: "disabled", scale: "css" });
              await context.setOffline(false);
              await retry.click();
              await openSettings(page);
            }
          } else {
            await expect(page.getByRole("alert").filter({ hasText: /Choose the file again/ })).toBeVisible();
          }
          await expect(apply(page)).toHaveCount(0);
          if (["race", "stale", "offline", "interrupted"].includes(scenario)) {
            await review(page, name, expected.revision);
            await button(page, "Cancel restore").click();
          }
          expect(isDeepStrictEqual(await document(owner.request), expected)).toBe(true);
          expect(writes).toBe(scenario === "race" || scenario === "interrupted" ? 1 : 0);
        }
        expect(checks).toBeGreaterThan(0);
      } finally { await owner.close(); }
    });
  }
});
