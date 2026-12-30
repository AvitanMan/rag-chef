import { test as base, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { Recipe } from "../../../app/lib/recipe-types";

type ImportRecipe = (title: string, instructions: string[], ingredients?: Recipe["ingredients"]) => Promise<Recipe>;

/** Exercise the reviewed import route and remove only this test's synthetic recipes. */
export const test = base.extend<{ importRecipe: ImportRecipe }>({
  importRecipe: async ({ request }, provide) => {
    const state = process.env.RAG_CHEF_TEST_STATE_DIR;
    if (!state || realpathSync(state) !== realpathSync(resolve(process.cwd(), "..", "d1-state"))) throw new Error("Cooking regressions require the isolated test harness.");
    const importedIds: string[] = [];
    const catalogCountBefore = (await (await request.get("/api/recipes/catalog")).json()).recipes.length;
    await provide(async (title, instructions, ingredients = [{ name: "rice", measure: "200 g" }]) => {
      const source = { sourceUrl: "https://en.wikibooks.org/wiki/Cookbook:" + title.replaceAll(" ", "_"), title, ingredients, instructions, servings: 2 };
      const reviewHash = createHash("sha256").update(JSON.stringify(source)).digest("hex");
      const response = await request.post("/api/admin/recipes/import", { headers: { "Idempotency-Key": crypto.randomUUID() }, data: { recipes: [{ ...source, reviewed: true, reviewHash }] } });
      expect(response.status()).toBe(202);
      const accepted = await response.json();
      expect(accepted.statusUrl).toBe(`/api/admin/catalog/jobs/${accepted.job.id}`);
      let job = accepted.job;
      await expect.poll(async () => {
        const status = await request.get(accepted.statusUrl);
        expect(status.ok()).toBeTruthy();
        job = (await status.json()).job;
        return job.status;
      }, { timeout: 30_000 }).toBe("succeeded");
      const result = job.result.results[0];
      if (result.catalogId) importedIds.push(result.catalogId);
      expect(result.status).not.toBe("failed");
      const catalog = await (await request.get("/api/recipes/catalog")).json();
      return catalog.recipes.find((item: Recipe) => item.id === result.catalogId);
    });
    if (!importedIds.length) return;
    if (!importedIds.every(id => /^wikibooks:[a-f0-9]{64}$/.test(id))) throw new Error("Unexpected synthetic recipe identity.");
    const sql = `DELETE FROM recipes WHERE id IN (${importedIds.map(id => `'${id}'`).join(",")});`;
    execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "DB", "--local", "--config", "wrangler.jsonc", "--persist-to", state, "--command", sql], { timeout: 20000, stdio: "pipe" });
    expect((await (await request.get("/api/recipes/catalog")).json()).recipes.length).toBe(catalogCountBefore);
  },
});
