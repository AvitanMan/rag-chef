import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { expect, test, type Download, type Page, type Request } from "@playwright/test";
import { parseKitchenBackup } from "../../../app/lib/kitchen-backup";
import { DEFAULT_COOKING_PROFILE, type KitchenDocument, type KitchenState } from "../../../app/lib/kitchen-types";
import { baseURL, createKitchen, document, emptyState, joinKitchen, login, save } from "./hosted-kitchen";
import { isKitchenWrite } from "./kitchen-requests";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const stock = (id: string): KitchenState => ({
  ...emptyState(), cookingProfile: DEFAULT_COOKING_PROFILE, pantry: [{ id, name: "lentils", measure: "83 g" }],
});

async function settings(page: Page, household: string) {
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  if (!await button(page, "Export backup").isVisible()) await button(page, "Settings").click();
  await expect(page.getByRole("heading", { name: household, exact: true })).toBeVisible();
  await expect(button(page, "Export backup")).toBeVisible();
}

// Delay only the response to this click. The real hosted Worker still checks the cookie and membership.
async function heldExport(page: Page, downloads: Download[], whilePending?: () => Promise<void>) {
  const count = downloads.length;
  const { promise: pending, resolve: release } = Promise.withResolvers<void>();
  let request: Request;
  let status = 0;
  await page.route("**/api/session", async route => {
    request = route.request();
    const response = await route.fetch();
    status = response.status();
    await pending;
    await route.fulfill({ response });
  }, { times: 1 });
  try {
    await button(page, "Export backup").click();
    await expect.poll(() => status).toBe(200);
    await expect(button(page, "Export backup")).toBeDisabled();
    expect(downloads.length).toBe(count);
    await whilePending?.();
    const delivered = page.waitForResponse(response => response.request() === request);
    release();
    await (await delivered).finished();
  } finally { release(); }
}

async function verifyDownload(page: Page, downloads: Download[], expected: KitchenState) {
  await heldExport(page, downloads);
  await expect.poll(() => downloads.length).toBe(1);
  const [download] = downloads;
  try {
    expect(download.suggestedFilename()).toBe("rag-chef-kitchen-backup.json");
    const parsed = parseKitchenBackup(await readFile(await download.path(), "utf8"));
    // Only report the comparison result, never the file or its state.
    expect(parsed.backupVersion).toBe(2);
    expect(isDeepStrictEqual(parsed.state, expected), "Backup matches the displayed household").toBe(true);
  } finally { await download.delete(); }
}

const cases = {
  success: "waits for fresh membership before downloading the displayed kitchen",
  offline: "hides private data offline and requires a new click after retry",
  revoke: "blocks a member removed by the owner in another tab",
  switch: "blocks an old tab after another account signs in",
};

test.describe("household export", () => {
  test.skip(process.env.RAG_CHEF_HOSTED_TEST !== "1", "Use the disposable hosted runner.");
  for (const [scenario, title] of Object.entries(cases)) {
    test(title, async ({ browser, context, page }, info) => {
      const suffix = `export-${scenario}-${info.project.name}`;
      const owner = `owner-${suffix}`, member = `member-${suffix}`, other = `other-${suffix}`;
      const ownerContext = await browser.newContext({ baseURL, viewport: page.viewportSize() });
      const marker = crypto.randomUUID();
      const downloads: Download[] = [];
      let leaked = false, writes = 0, checks = 0;
      const inspect = (text: string) => { if (text.includes(marker) || text.includes("backupVersion")) leaked = true; };
      const objectLogs: Promise<boolean>[] = [];
      page.on("console", message => {
        inspect(message.text());
        // Console text can collapse an entire logged object to "Object". Return only a flag.
        for (const arg of message.args()) objectLogs.push(arg.evaluate((value, id) => {
          if (!value || typeof value !== "object") return false;
          try {
            const text = JSON.stringify(value);
            return text.includes(id) || text.includes("backupVersion");
          } catch { return false; }
        }, marker));
      });
      page.on("pageerror", error => inspect(error.message));
      page.on("download", download => downloads.push(download));
      page.on("request", req => {
        if (isKitchenWrite(req)) writes++;
        if (new URL(req.url()).pathname === "/api/session") checks++;
      });
      try {
        const home = await createKitchen(ownerContext, owner);
        await joinKitchen(ownerContext, context, member);
        const before = await save(ownerContext.request, home.headers, stock(marker));
        const sibling = scenario === "switch" ? await context.newPage() : null;
        await page.bringToFront();
        await page.goto("/");
        await settings(page, owner);
        await expect(page.getByText(`Signed in as ${member}@example.test (Member)`, { exact: true })).toBeVisible();
        const displayed = page.getByText(`Household · ${owner}`, { exact: true });
        await expect(displayed).toBeVisible();

        let second: KitchenDocument | undefined;
        async function switchAccount() {
          const changed = await createKitchen(context, other);
          second = await save(context.request, changed.headers, stock(crypto.randomUUID()));
        }
        async function deniedExport() {
          // Confirm the old Settings tab is still visible when the member acts.
          await expect(displayed).toBeVisible();
          const prior = checks;
          await button(page, "Export backup").click();
          await expect.poll(() => checks).toBeGreaterThan(prior);
          await expect(page.getByText(owner, { exact: false })).toHaveCount(0);
          await expect(page.getByRole("heading", { name: "Kitchen backup", exact: true })).toHaveCount(0);
          await expect(page.getByRole("region", { name: "Shared kitchen settings" })).toHaveCount(0);
          expect(downloads.length).toBe(0);
        }

        const retry = button(page, "Retry sign-in status");
        if (scenario === "success") {
          await verifyDownload(page, downloads, before.state!);
          // The newer session must supersede a positive response to a second export.
          await heldExport(page, downloads, async () => {
            await switchAccount();
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await expect(displayed).toHaveCount(0);
            await settings(page, other);
          });
          await expect(page.getByText(`Household · ${other}`, { exact: true })).toBeVisible();
        } else if (scenario === "offline") {
          // A focus refresh superseding an action must also fail closed.
          let intercepted = 0;
          let resume!: () => void;
          const held = new Promise<void>(resolve => { resume = resolve; });
          await page.route("**/api/session", async route => {
            intercepted++;
            await held;
            await route.abort();
          }, { times: 2 });
          try {
            await button(page, "Export backup").click();
            await expect.poll(() => intercepted).toBe(1);
            await page.evaluate(() => window.dispatchEvent(new Event("focus")));
            await expect.poll(() => intercepted).toBe(2);
          } finally { resume(); }
          await expect(displayed).toHaveCount(0);
          await retry.click();
          await settings(page, owner);
          await context.setOffline(true);
          await deniedExport();
          await expect(page.getByRole("main").getByRole("alert")).toContainText("Reconnect and retry");
          await expect(page.getByText(member, { exact: false })).toHaveCount(0);
          await context.setOffline(false);
          await retry.click();
          await settings(page, owner);
          await expect(displayed).toBeVisible();
          expect(downloads.length).toBe(0);
          await verifyDownload(page, downloads, before.state!);
        } else if (scenario === "revoke") {
          const ownerTab = await ownerContext.newPage();
          await ownerTab.goto("/");
          await settings(ownerTab, owner);
          await button(ownerTab, `Remove ${member}`).click();
          await expect(ownerTab.getByText("Kitchen settings updated.")).toBeVisible();
          await deniedExport();
          await expect(page.getByText(/Your access changed/)).toBeVisible();
          await expect(page.getByText("An invitation is needed.", { exact: false })).toBeVisible();
          await expect(retry).toBeVisible();
          await button(page, "Sign out").click();
          await expect(button(page, "Continue with Google")).toBeVisible();
          await login(context, owner);
          await retry.click();
          await settings(page, owner);
        } else if (sibling) {
          await switchAccount();
          await sibling.goto("/");
          await settings(sibling, other);
          await deniedExport();
          await expect(page.getByText(/Your access changed/)).toBeVisible();
          await settings(page, other);
        }

        if (second) expect(isDeepStrictEqual(await document(context.request), second)).toBe(true);
        expect(isDeepStrictEqual(await document(ownerContext.request), before)).toBe(true);
        expect(downloads.length).toBe(scenario === "success" || scenario === "offline" ? 1 : 0);
        expect(writes).toBe(0);
        expect(leaked || (await Promise.all(objectLogs)).some(Boolean), "Console or page error contained backup data").toBe(false);
      } finally { await ownerContext.close(); }
    });
  }
});
