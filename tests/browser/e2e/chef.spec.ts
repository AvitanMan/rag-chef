import { chefRetryAlert } from "./app-alerts";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import type { Recipe, RecipeMetadata } from "../../../app/lib/recipe-types";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import { openPantryAdd, showPantryBatches } from "./pantry-helpers";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import { isKitchenWrite } from "./kitchen-requests";
import { saved } from "./pending-kitchen-outbox";

const modelURL = process.env.RAG_CHEF_TEST_MODEL_URL;
if (!modelURL || new URL(modelURL).hostname !== "127.0.0.1") throw new Error("Use the disposable model stub through pnpm test:e2e.");
async function control(values: { mode?: string; unavailable?: boolean; resetCalls?: boolean; release?: boolean }) {
  const response = await fetch(`${modelURL}/__test/control`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(values) });
  expect(response.ok).toBeTruthy();
  return response.json();
}
async function ask(page: Page, query: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  return submitChef(page, query);
}
async function submitChef(page: Page, query: string) {
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill(query);
  const result = page.waitForResponse((response) => response.url().endsWith("/api/chef") && response.request().method() === "POST");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/ }).click();
  const response = await result;
  expect(response.ok()).toBeTruthy();
  return response.json();
}

test.beforeEach(async () => { await control({ resetCalls: true }); });
test.afterEach(async () => { await control({ resetCalls: true, release: true }); });

const emptyKitchen = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: false });
async function saveKitchen(request: APIRequestContext, state: KitchenState) {
  const current = await (await request.get("/api/kitchen")).json();
  expect((await request.put("/api/kitchen", { data: { revision: current.revision, state } })).ok()).toBeTruthy();
}

test.describe("instant dinner picks", () => {
  function trackDiscoveryRequests(page: Page) {
    const requests: string[] = [];
    page.on("request", req => {
      if (isKitchenWrite(req) || ["/api/chef", "/api/recipes"].includes(new URL(req.url()).pathname)) requests.push(req.url());
    });
    return requests;
  }
  async function openChef(page: Page) {
    await page.goto("/");
    await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  }
  async function expectNoModelCalls() {
    const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: unknown[] };
    expect(status.calls).toEqual([]);
  }
  async function refreshFromKitchen(page: Page) {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/kitchen" && r.request().method() === "GET");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect((await response).ok()).toBeTruthy();
  }
  test.beforeEach(async ({ request }) => { await saveKitchen(request, emptyKitchen()); });

  test("opening Chef shows three catalog picks without searching or calling a model", async ({ page, request }, testInfo) => {
    const state = { ...emptyKitchen(), pantry: [{ id: "rice", name: "rice", measure: "200 g" }, { id: "tomato", name: "tomato", measure: "2" }] };
    await saveKitchen(request, state);
    const kitchenBefore = await (await request.get("/api/kitchen")).json();
    const catalogBefore = await (await request.get("/api/recipes/catalog")).json();
    const unexpectedRequests = trackDiscoveryRequests(page);
    await openChef(page);
    await expect(page.getByRole("heading", { name: "Pantry picks", exact: true })).toBeVisible();
    await expect(page.locator(".recipe-card")).toHaveCount(3);
    await expect(page.locator(".recipe-card").first()).toContainText("Tomato Rice");
    await expect(page.locator(".recipe-card").first().locator(".estimate-outcome")).toHaveText("Known quantities are covered.");
    await expect(page.getByRole("button", { name: "Find my dinner", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh matches", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Plan the week", exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Quick prompts", { exact: true })).toHaveCount(0);
    await expectNoModelCalls();
    expect(unexpectedRequests).toEqual([]);
    expect(await (await request.get("/api/kitchen")).json()).toEqual(kitchenBefore);
    expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(catalogBefore);
    await page.screenshot({ path: testInfo.outputPath("instant-picks.png"), fullPage: true });
  });

  test("an empty pantry still has dinner ideas and the empty request uses the existing default", async ({ page, request }) => {
    const before = await (await request.get("/api/kitchen")).json();
    await openChef(page);
    await expect(page.getByRole("heading", { name: "Dinner ideas", exact: true })).toBeVisible();
    await expect(page.locator(".recipe-card")).toHaveCount(3);
    await expect(page.locator(".recipe-card .estimate-outcome")).toHaveText([/^Needs /, /^Needs /, /^Needs /]);
    await expect(page.locator(".chef-composer")).toContainText("No pantry items yet. You can still choose dinner.");
    await expectNoModelCalls();
    const outgoing = page.waitForRequest((request) => request.url().endsWith("/api/chef"));
    const answer = await submitChef(page, "");
    expect((await outgoing).postDataJSON()).toMatchObject({ query: "What can I cook with what I have?", pantry: [] });
    await expect(page.locator(".chef-answer")).toBeVisible();
    expect(answer.recommendations.length).toBeGreaterThan(0);
    await expect(page.locator(".recipe-card")).toHaveCount(answer.recommendations.length);
    expect(await page.locator(".recipe-card").count()).toBeLessThanOrEqual(3);
    expect(await (await request.get("/api/kitchen")).json()).toEqual(before);
  });

  test("loading and catalog failure show no starter picks and retry restores catalog choices", async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    await page.route("**/api/recipes/catalog", async (route) => {
      if (++reads === 1) { await pending; await route.fulfill({ status: 503, json: { error: "Test catalog unavailable" } }); }
      else await route.continue();
    });
    try {
      await openChef(page);
      await expect(page.getByRole("status").filter({ hasText: "Loading your recipe collection…" })).toBeVisible();
      await expect(page.locator(".recipe-card")).toHaveCount(0);
    } finally { release(); }
    const catalogError = chefRetryAlert(page, "Retry recipes");
    await expect(catalogError).toContainText("The recipe collection could not load.");
    await expect(page.locator(".recipe-card")).toHaveCount(0);
    await catalogError.getByRole("button", { name: "Retry recipes", exact: true }).click();
    await expect(catalogError).toHaveCount(0);
    await expect(page.locator(".recipe-card")).toHaveCount(3);
    expect(reads).toBe(2);
    await expectNoModelCalls();
  });

  for (const empty of [true, false]) {
    test(`${empty ? "an empty collection" : "saved exclusions hiding every recipe"} has its own explanation`, async ({ page }) => {
      if (empty) await page.route("**/api/recipes/catalog", (route) => route.fulfill({ json: { recipes: [], metadataByRecipeId: {} } }));
      await openChef(page);
      if (!empty) {
        await page.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("textbox", { name: "Allergies", exact: true }).fill("rice, cheese, groundnuts, garlic, carrot, eggplant, beef");
        await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
        await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
      }
      if (empty) await expect(page.getByRole("button", { name: "Load starter recipes", exact: true })).toBeVisible();
      else await expect(page.locator(".empty-state")).toContainText("Your saved exclusions hide the available recipes.");
      await expect(page.locator(".recipe-card")).toHaveCount(0);
      await expectNoModelCalls();
    });
  }

  test("saved allergies and diet filter instant picks while dislikes reduce their priority", async ({ page, request }) => {
    await saveKitchen(request, { ...emptyKitchen(), pantry: [{ id: "rice", name: "rice", measure: "200 g" }, { id: "tomato", name: "tomato", measure: "2" }, { id: "beans", name: "beans", measure: "400 g" }, { id: "garlic", name: "garlic", measure: "2 cloves" }] });
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByLabel("Diet", { exact: false }).selectOption("Vegan");
    await page.getByRole("textbox", { name: "Allergies", exact: true }).fill("milk, peanut");
    await page.getByRole("textbox", { name: "Dislikes", exact: true }).fill("tomato");
    await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
    await expect(page.locator(".recipe-card")).toHaveCount(3);
    await expect(page.locator(".recipe-card").first()).toContainText("Garlic Beans");
    for (const excluded of ["Cheese Pasta", "Peanut Noodles", "Salmon Bowl", "Beef Stew"]) await expect(page.locator(".recipe-card").filter({ hasText: excluded })).toHaveCount(0);
    await expect(page.locator(".diet-note").first()).toContainText("Diet not verified");
    await expectNoModelCalls();
  });

  test("retrying a failed dinner estimate uses the latest portions and the loaded catalog", async ({ page, request }) => {
    const { recipes }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
    const rice = recipes.find(recipe => recipe.id === "fixture-tomato-rice")!;
    await saveKitchen(request, { ...emptyKitchen(), pantry: [
      { id: "rice", name: "rice", measure: "200 g" }, { id: "tomato", name: "tomato", measure: "4" },
    ] });
    let catalogReads = 0;
    await page.route("**/api/recipes/catalog", route => {
      catalogReads++;
      return route.fulfill({ json: { recipes: [rice] } });
    });
    const before = await saved(request);
    const activity = trackDiscoveryRequests(page);
    await page.goto("/");
    const outcome = page.locator(".recipe-card .estimate-outcome");
    await expect(outcome).toHaveText("Known quantities are covered.");
    await page.locator(".dinner-context > summary").click();
    const portions = page.getByRole("spinbutton", { name: "Chef portions" });
    // Fail one candidate snapshot after the catalog has loaded. Other clones run normally.
    await page.evaluate(recipeId => {
      window.structuredClone = new Proxy(window.structuredClone, {
        apply(clone, receiver, args) {
          if (args[0]?.id === recipeId) {
            window.structuredClone = clone;
            throw new DOMException("Synthetic snapshot failure", "DataCloneError");
          }
          return Reflect.apply(clone, receiver, args);
        },
      });
    }, rice.id);
    await portions.fill("4");
    const estimateError = chefRetryAlert(page, "Retry dinner estimates");
    await expect(estimateError).toContainText("Dinner estimates could not load.");
    await expect(page.locator(".recipe-card")).toHaveCount(0);
    await estimateError.getByRole("button", { name: "Retry dinner estimates", exact: true }).click();
    await expect(outcome).toHaveText("Needs 200 g more rice");
    await expect(portions).toHaveValue("4");
    await expect(page.getByRole("button", { name: "Retry dinner estimates", exact: true })).toHaveCount(0);
    expect(catalogReads).toBe(1);
    expect(activity).toEqual([]);
    await expectNoModelCalls();
    expect(await saved(request)).toEqual(before);
  });

  test("local discovery ranks the full catalog and keeps the latest portion edit and typed request", async ({ page, request }, info) => {
    const { recipes: originals }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
    const source = originals.find(recipe => recipe.id === "fixture-tomato-rice")!;
    const food = ["tomato", "carrot", "broccoli", "onion", "pepper"];
    // All 214 recipes match the same pantry names. Alphabetical order used to put Dill fourth.
    const labels = ["Apple Rice", "Basil Rice", "Carrot Rice", "Dill Rice"];
    const recipes = Array.from({ length: 214 }, (_, index) => ({
      ...source, id: `synthetic-rice-${index}`, title: labels[index] ?? `Z Rice ${index}`,
      ingredients: [{ name: "rice", measure: index === 3 ? "70 g" : "200 g" }, ...food.map(name => ({ name, measure: "1" }))],
    }));
    const pantry = [{ id: "rice", name: "rice", measure: "140 g" }, ...food.map(name => ({ id: name, name, measure: "5" })),
      ...Array.from({ length: 34 }, (_, i) => ({ id: `spare-${i}`, name: `spare ingredient ${i}`, measure: "1" }))];
    await saveKitchen(request, { ...emptyKitchen(), migratedLegacy: true, pantry });
    await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes } }));
    const activity = trackDiscoveryRequests(page);
    const before = await saved(request);
    await page.goto("/");
    const titles = page.locator(".recipe-card .recipe-title-button");
    await expect(titles).toHaveText(["Dill Rice", "Apple Rice", "Basil Rice"]);
    const dill = page.locator(".recipe-card").filter({ has: page.getByRole("button", { name: "Dill Rice", exact: true }) });
    await expect(dill.locator(".estimate-outcome")).toHaveText("Known quantities are covered.");
    await page.locator(".dinner-context > summary").click();
    const portions = page.getByRole("spinbutton", { name: "Chef portions" });
    // Schedule typing from a separate browser task as soon as the latest scan becomes visible.
    // A synchronous scan that monopolizes the UI cannot satisfy this observation.
    const probe = await page.evaluateHandle(() => {
      const observation = { pendingAtEdit: false, cardsAtEdit: -1, inserted: false };
      const pending = () => Array.from(document.querySelectorAll<HTMLElement>('[role="status"]'))
        .some(el => el.textContent?.includes("Checking pantry amounts for dinner") && el.getClientRects().length > 0);
      const observer = new MutationObserver(() => {
        if (!pending() || !document.querySelector(".dinner-context > summary")?.textContent?.includes("4 servings")) return;
        observer.disconnect();
        setTimeout(() => {
          observation.pendingAtEdit = pending();
          observation.cardsAtEdit = document.querySelectorAll(".recipe-card").length;
          const field = document.querySelector<HTMLTextAreaElement>("#chef-query")!;
          field.focus();
          observation.inserted = document.execCommand("insertText", false, "Quick dinner for four");
        }, 0);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      return observation;
    });
    const start = await page.evaluate(() => performance.now());
    await portions.fill("6");
    await portions.press("Enter");
    await portions.fill("4");
    await portions.press("Enter");
    const input = page.getByRole("textbox", { name: "Dinner request" });
    await expect(input).toHaveValue("Quick dinner for four");
    const interaction = await probe.jsonValue();
    await probe.dispose();
    expect(interaction).toEqual({ pendingAtEdit: true, cardsAtEdit: 0, inserted: true });
    await expect(titles).toHaveText(["Dill Rice", "Apple Rice", "Basil Rice"]);
    await expect(dill.locator(".estimate-outcome")).toHaveText("Known quantities are covered.");
    const apple = page.locator(".recipe-card").filter({ has: page.getByRole("button", { name: "Apple Rice", exact: true }) });
    await expect(apple.locator(".estimate-outcome")).toHaveText("Needs 260 g more rice");
    await expect(input).toHaveValue("Quick dinner for four");
    const elapsedMs = Math.round(await page.evaluate(() => performance.now()) - start);
    await info.attach("large catalog interaction", { contentType: "application/json",
      body: JSON.stringify({ recipes: recipes.length, pantryEntries: pantry.length, finalPortions: 4, elapsedMs, ...interaction }) });
    expect(activity).toEqual([]);
    await expectNoModelCalls();
    expect(await saved(request)).toEqual(before);

    await dill.getByRole("button", { name: "Dill Rice", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Dill Rice", exact: true });
    await expect(drawer.locator(".estimate-outcome")).toHaveText("Known quantities are covered.");
    await saveKitchen(request, { ...before.state!, pantry: pantry.filter(stock => stock.id !== "rice") });
    await refreshFromKitchen(page);
    await expect(titles).toHaveText(["Apple Rice", "Basil Rice", "Carrot Rice"]);
    await expect(drawer.locator(".estimate-outcome")).toHaveText("Needs 140 g more rice");
    await expect(drawer.getByRole("button", { name: "Choose for tonight", exact: true })).toBeEnabled();
    expect(activity).toEqual([]);
    await expectNoModelCalls();
  });

  test("card, drawer and replacement review use the same measured dinner and refresh changed stock", async ({ page, request }) => {
    await page.clock.setFixedTime(new Date("2026-10-22T12:00:00+03:00"));
    const { recipes: catalog }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
    const recipes = catalog.filter(r => ["fixture-tomato-rice", "fixture-cheese-pasta", "fixture-unknown-soup"].includes(r.id));
    const rice = recipes.find(r => r.id === "fixture-tomato-rice")!;
    const original = createPlannedMeal("2026-10-23", recipes.find(r => r.id === "fixture-cheese-pasta")!);
    const reserved = createPlannedMeal("2026-10-25", rice);
    const state: KitchenState = { ...emptyKitchen(), migratedLegacy: true, meals: { [original.date]: original, [reserved.date]: reserved }, pantry: [
      { id: "rice", name: "rice", measure: "340 g" }, { id: "tomato", name: "tomato", measure: "8", location: "freezer" },
      { id: "carrot", name: "carrot", measure: "200 g" }, { id: "stock", name: "vegetable stock", measure: "" },
    ] };
    await saveKitchen(request, state);
    await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes } }));
    const activity = trackDiscoveryRequests(page);
    await page.goto("/");
    const card = page.locator(".recipe-card").filter({ has: page.getByRole("button", { name: rice.title, exact: true }) });
    const soup = page.locator(".recipe-card").filter({ has: page.getByRole("button", { name: "Garden Soup", exact: true }) });
    await expect(soup).toContainText("Review amount: vegetable stock.");
    await expect(soup).toContainText("Yield unknown, one recipe batch");
    await page.locator(".dinner-context > summary").click();
    const day = page.getByLabel("Dinner day", { exact: true });
    await day.fill("2026-10-29");
    await expect(card.locator(".estimate-outcome")).toHaveText("Known quantities are covered.");
    const portions = page.getByRole("spinbutton", { name: "Chef portions" });
    await portions.fill("4");
    await portions.press("Enter");
    await expect(card.locator(".estimate-outcome")).toHaveText("Needs 60 g more rice");
    await day.fill(original.date);
    await expect(card.locator(".estimate-outcome")).toHaveText("Needs 260 g more rice");
    await portions.fill("2");
    await portions.press("Enter");
    await expect(card.locator(".estimate-outcome")).toHaveText("Needs 60 g more rice");
    await expect(card).toContainText("Includes frozen stock:");
    await card.getByRole("button", { name: rice.title, exact: true }).click();
    const drawer = page.getByRole("dialog", { name: rice.title, exact: true });
    await expect(drawer.locator(".estimate-outcome")).toHaveText("Needs 60 g more rice");
    await expect(drawer).toContainText("Check preparation before cooking.");
    await drawer.getByRole("button", { name: "Choose for Friday", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Replace dinner", exact: true });
    await expect(review.locator(".estimate-outcome")).toHaveText("Needs 60 g more rice");
    await saveKitchen(request, { ...state, pantry: state.pantry.map(batch => batch.id === "rice" ? { ...batch, measure: "300 g" } : batch) });
    const beforeConfirm = await saved(request);
    await refreshFromKitchen(page);
    await expect(review.getByRole("status")).toContainText("The dinner estimate below has been refreshed");
    await expect(review.locator(".estimate-outcome")).toHaveText("Needs 100 g more rice");
    expect(activity).toEqual([]);
    await expectNoModelCalls();
    await review.getByRole("button", { name: "Replace dinner", exact: true }).click();
    await expect(page.getByRole("region", { name: "Chosen dinner" })).toContainText("rice: 100 g");
    await expect.poll(async () => (await saved(request)).state?.meals[original.date]?.recipeId).toBe(rice.id);
    const after = (await saved(request)).state!;
    expect(after.meals[original.date]).toMatchObject({ servings: 2, status: "planned", recipe: rice });
    expect(after.meals[reserved.date]).toEqual(beforeConfirm.state!.meals[reserved.date]);
    expect(after.pantry).toEqual(beforeConfirm.state!.pantry);
  });

  test("local picks respect the original query and its refinement after a failed Chef request", async ({ page, request }) => {
    const { recipes }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
    await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: recipes.filter(recipe =>
      ["fixture-tomato-rice", "fixture-cheese-pasta", "fixture-vegan-beans", "fixture-unknown-soup"].includes(recipe.id)) } }));
    await openChef(page);
    const query = "Find dinner without rice";
    await submitChef(page, query);
    await submitChef(page, "without pasta");
    const failed: Array<{ query: string; refinements: string[] }> = [];
    await page.route("**/api/chef", route => {
      failed.push(route.request().postDataJSON());
      return route.fulfill({ status: 503, json: { error: "Synthetic Chef outage" } });
    });
    await page.getByRole("textbox", { name: "Dinner request" }).fill("without beans");
    await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
    const outage = chefRetryAlert(page, "Retry Chef");
    await expect(outage).toContainText("Chef is unavailable");
    await expect(page.locator(".recipe-card .recipe-title-button")).toHaveText(["Garden Soup"]);
    await expect(page.locator(".recipe-card .estimate-outcome")).toContainText("Needs ");
    await saveKitchen(request, { ...emptyKitchen(), migratedLegacy: true, pantry: [
      { id: "carrot", name: "carrot", measure: "200 g" }, { id: "stock", name: "vegetable stock", measure: "500 ml" },
    ] });
    const refreshed = await saved(request);
    await refreshFromKitchen(page);
    await expect(outage).toContainText("Chef is unavailable");
    await expect(page.locator(".recipe-card .recipe-title-button")).toHaveText(["Garden Soup"]);
    await expect(page.locator(".recipe-card .estimate-outcome")).toHaveText("Known quantities are covered.");
    await outage.getByRole("button", { name: "Retry Chef", exact: true }).click();
    await expect(outage).toContainText("Chef is unavailable");
    await expect(page.locator(".recipe-card .recipe-title-button")).toHaveText(["Garden Soup"]);
    expect(failed).toHaveLength(2);
    for (const body of failed) expect(body).toMatchObject({ query, refinements: ["without pasta", "without beans"] });
    await page.getByRole("textbox", { name: "Dinner request" }).fill("without carrots");
    await page.getByRole("button", { name: "Update dinner ideas", exact: true }).click();
    await expect(page.getByText("No local dinner fits this request.", { exact: true })).toBeVisible();
    await expect(page.locator(".recipe-card")).toHaveCount(0);
    expect(await saved(request)).toEqual(refreshed);
  });

  test("instant picks update as stock expires, is added, and becomes depleted", async ({ page, request }) => {
    const tomatoCard = page.locator(".recipe-card").filter({ has: page.getByRole("heading", { name: "Tomato Rice", exact: true }) });
    await page.clock.install({ time: new Date("2026-10-22T23:59:45+03:00") });
    await saveKitchen(request, { ...emptyKitchen(), pantry: [{ id: "rice", name: "rice", measure: "200 g", useBy: "2026-10-22" }, { id: "tomato-zero", name: "tomato", measure: "0" }] });
    const { recipes }: { recipes: Recipe[] } = await (await request.get("/api/recipes/catalog")).json();
    await page.route("**/api/recipes/catalog", route => route.fulfill({ json: {
      recipes: recipes.filter(recipe => ["fixture-tomato-rice", "fixture-cheese-pasta", "fixture-vegan-beans"].includes(recipe.id)),
    } }));
    await openChef(page);
    await expect(page.getByRole("heading", { name: "Pantry picks", exact: true })).toBeVisible();
    await expect(tomatoCard.locator(".estimate-outcome")).toHaveText("Needs 2 more tomato");
    await page.clock.fastForward(31_000);
    await expect(page.getByRole("heading", { name: "Dinner ideas", exact: true })).toBeVisible();
    await expect(tomatoCard.locator(".estimate-outcome")).toContainText("Needs 200 g more rice");
    await page.getByRole("button", { name: "+ Add ingredient", exact: true }).click();
    await page.getByRole("textbox", { name: "Ingredient name", exact: true }).fill("tomato");
    await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
    await page.getByRole("button", { name: "Confirm new batch", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Pantry picks", exact: true })).toBeVisible();
    await expect(tomatoCard).toContainText("Review amount: tomato.");
    await expect(tomatoCard.locator(".estimate-outcome")).toContainText("Needs 200 g more rice");
    await page.getByRole("button", { name: /Pantry/ }).filter({ visible: true }).first().click();
    await showPantryBatches(page);
    await page.getByRole("textbox", { name: "Available tomato", exact: true }).last().fill("0");
    await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Dinner ideas", exact: true })).toBeVisible();
    await expect(tomatoCard).not.toContainText("Review amount: tomato.");
    await expectNoModelCalls();
  });
});

test("Chef evidence quotes approved source records and keeps ingredient quantities intact", async ({ page, request }, testInfo) => {
  const before = await (await request.get("/api/recipes/catalog")).json() as { recipes: Recipe[] };
  await page.goto("/");
  await page.getByRole("button", { name: "Chef", exact: true }).filter({ visible: true }).first().click();
  const answer = await submitChef(page, "Tomato Rice");
  expect(answer.generation).toBe("ai");
  expect(answer.sourceFacts).toHaveLength(1);
  expect(answer.sourceFacts[0]).toMatchObject({ recipeId: "fixture-tomato-rice", evidenceId: "I1" });
  expect(answer.sourceFacts[0].fact).toContain("rice");
  expect(answer.sourceFacts[0].fact).toContain("200 g");
  await page.locator(".grounding-disclosure > summary").click();
  const grounding = page.getByRole("region", { name: "How Chef found this", exact: true });
  await expect(grounding).toContainText(`${answer.retrieval.catalogCount} approved recipes checked`);
  await expect(grounding).toContainText(`${answer.recipes.length} source recipe retrieved`);
  await expect(grounding).toContainText("AI selected recipes · Original source excerpts");
  await expect(grounding.locator("blockquote").first()).toHaveText(answer.sourceFacts[0].fact);
  await expect(grounding.getByRole("link")).toHaveAttribute("href", answer.citations[0].sourceUrl);
  await expect(grounding.getByText("Cited recipe excerpt", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("rag-evidence.png"), fullPage: true });
  const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: Array<{ path: string; body: { messages?: Array<{ role: string; content: string }> } }> };
  const prompt = status.calls.find((call) => call.path === "/api/chat")!.body.messages!.find((message) => message.role === "user")!.content;
  const record = JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2)).retrievedRecipes[0];
  const source = before.recipes.find((recipe) => recipe.id === "fixture-tomato-rice")!;
  expect(Object.hasOwn(record, "ingredients")).toBe(false);
  expect(Object.hasOwn(record, "instructions")).toBe(false);
  expect(record.evidence).toEqual([
    ...source.ingredients.map((ingredient, index) => ({ evidenceId: `I${index + 1}`, text: [ingredient.measure, ingredient.name].filter(Boolean).join(" ") })),
    ...source.instructions.map((text, index) => ({ evidenceId: `S${index + 1}`, text })),
  ]);
  if (await page.locator(".grounding-disclosure").getAttribute("open") === null) await page.locator(".grounding-disclosure > summary").click();
  await grounding.getByRole("button", { name: "Open evidence for Tomato Rice", exact: true }).click();
  await expect(page.locator(".source-facts")).toContainText(answer.sourceFacts[0].fact);
  await expect(page.getByRole("dialog")).toContainText("Simmer the rice and tomatoes for 10 minutes.");
  expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(before);
});

test("a missing compound dish abstains instead of recommending a dish sharing only one ingredient", async ({ page, request }) => {
  const answer = await ask(page, "Beef Wellington");
  expect(answer.outcome).toBe("no_match");
  expect(answer.recipes).toEqual([]);
  expect(answer.recommendations).toEqual([]);
  await expect(page.locator(".chef-answer")).toContainText("could not find a relevant recipe");
  await expect(page.locator(".recipe-card")).toHaveCount(0);
  const grounding = page.getByRole("region", { name: "How Chef found this" });
  await expect(grounding).toContainText("No supported match · No AI answer used");
  await expect(grounding.locator(".grounding-source")).toHaveCount(0);
  const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: Array<{ path: string }> };
  expect(status.calls.filter((call) => call.path === "/api/chat")).toHaveLength(0);
  const search = await (await request.get("/api/recipes?q=Beef%20Wellington&pantry=beef,onion")).json();
  expect(search.outcome).toBe("no_match");
  expect(search.recipes).toEqual([]);
  const supported = await (await request.get("/api/recipes?q=beef%20dinner")).json();
  expect(supported.recipes.map((recipe: { title: string }) => recipe.title)).toEqual(["Beef Stew"]);
});

test("named searches and ingredient requests use the same concise shortlist in search and Chef", async ({ page, request }) => {
  for (const query of ["Cheese Pasta", "pasta with cheese"]) {
    const answer = await ask(page, query);
    expect(answer.recipes.map((recipe: { title: string }) => recipe.title)).toEqual(["Cheese Pasta"]);
    await expect(page.locator(".recipe-card")).toHaveCount(1);
    const found = await (await request.get(`/api/recipes?q=${encodeURIComponent(query)}`)).json();
    expect(found.recipes).toEqual(answer.recipes);
    const reason = query === "Cheese Pasta" ? "Matches the recipe you named." : "Matches your search words: pasta, cheese.";
    expect(answer.recommendations[0].matchReason).toBe(reason);
    expect(found.matchReasonsByRecipeId[answer.recipes[0].id]).toBe(reason);
    await expect(page.locator(".match-reason")).toHaveText(`Why this match: ${reason}`);
  }
});

test("invalid evidence IDs produce a labeled fallback rather than invented facts", async ({ page, request }) => {
  await saveKitchen(request, { ...emptyKitchen(), pantry: [{ id: "rice", name: "rice", measure: "200 g" }] });
  await control({ mode: "invalid_evidence", resetCalls: true });
  const answer = await ask(page, "Tomato Rice");
  expect(answer.generation).toBe("catalog_fallback");
  expect(answer.sourceFacts).toEqual([]);
  await page.locator(".grounding-disclosure > summary").click();
  const grounding = page.getByRole("region", { name: "How Chef found this" });
  await expect(grounding).toContainText("Catalog fallback · No AI answer used");
  await expect(grounding).toContainText("Retrieved recipe excerpt");
  await expect(grounding).not.toContainText("Cited recipe excerpt");
  expect(answer.recommendations[0].recipeId).toBe("fixture-tomato-rice");
  expect(answer.recommendations[0].matchReason).toBe("Matches the recipe you named.");
  await expect(page.locator(".match-reason")).toHaveText("Why this match: Matches the recipe you named.");
  await expect(page.locator(".recommendation-details")).toContainText("Missing ingredient names: tomato");
  await expect(page.locator(".chef-answer")).toContainText(/catalog|suggestions|unavailable/i);
});

test("provider failure preserves relevant recipe suggestions without changing saved kitchen", async ({ page, request }) => {
  const before = await (await request.get("/api/kitchen")).json();
  await control({ unavailable: true, resetCalls: true });
  const answer = await ask(page, "Tomato Rice");
  expect(answer.generation).toBe("catalog_fallback");
  expect(answer.recommendations[0].recipeId).toBe("fixture-tomato-rice");
  expect(answer.recommendations[0].matchReason).toBe("Matches the recipe you named.");
  await expect(page.locator(".match-reason")).toHaveText("Why this match: Matches the recipe you named.");
  await expect(page.getByRole("button", { name: "View Tomato Rice", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Choose for .*: Tomato Rice$/ })).toBeEnabled();
  expect(await (await request.get("/api/kitchen")).json()).toEqual(before);
});

test("request exclusions filter source recipes before Chef sees them and stay enforced during fallback", async ({ page, request }) => {
  const before = await (await request.get("/api/recipes/catalog")).json();
  for (const [query, forbidden] of [["Dinner but no pasta", ["Cheese Pasta", "Peanut Noodles"]], ["Rice without tomatoes", ["Tomato Rice", "Eggplant Stew"]]] as const) {
    const answer = await ask(page, query);
    expect(answer.recipes.length).toBeGreaterThan(0);
    for (const recipe of answer.recipes) expect(forbidden).not.toContain(recipe.title);
    const found = await (await request.get(`/api/recipes?q=${encodeURIComponent(query)}`)).json();
    expect(found.recipes.length).toBeGreaterThan(0);
    for (const recipe of found.recipes) expect(forbidden).not.toContain(recipe.title);
    const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: Array<{ path: string; body: { messages?: Array<{ role: string; content: string }> } }> };
    const chats = status.calls.filter((call) => call.path === "/api/chat");
    const prompt = chats.filter(call => !call.body.messages!.find(message => message.role === "user")!.content.startsWith('{"task":"verify_recipe_answer"')).at(-1)!.body.messages!.find((message) => message.role === "user")!.content;
    const context = JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2));
    expect(context.adaptationRequested).toBe(false);
    for (const recipe of context.retrievedRecipes) expect(forbidden).not.toContain(recipe.title);
    await control({ unavailable: true });
    const fallback = await (await request.post("/api/chef", { data: { query, provider: "ollama" } })).json();
    expect(fallback.generation).toBe("catalog_fallback");
    expect(fallback.recipes.length).toBeGreaterThan(0);
    for (const recipe of fallback.recipes) expect(forbidden).not.toContain(recipe.title);
    await control({ resetCalls: true });
  }
  expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(before);
});

test("meatless and dairy-free requests work in Chef and fallback without changing kitchen or sources", async ({ page, request }) => {
  const kitchenBefore = await (await request.get("/api/kitchen")).json();
  const catalogBefore = await (await request.get("/api/recipes/catalog")).json();
  for (const unavailable of [false, true]) {
    for (const [query, forbidden] of [["Meatless dinner", ["Beef Stew", "Salmon Bowl"]], ["Dairy-free dinner", ["Cheese Pasta"]]] as const) {
      await control({ unavailable, resetCalls: true });
      const answer = await ask(page, query);
      expect(answer.generation).toBe(unavailable ? "catalog_fallback" : "ai");
      expect(answer.recipes.length).toBeGreaterThan(0);
      for (const recipe of answer.recipes) expect(forbidden).not.toContain(recipe.title);
      const found = await (await request.get(`/api/recipes?q=${encodeURIComponent(query)}`)).json();
      expect(found.recipes.length).toBeGreaterThan(0);
      for (const recipe of found.recipes) expect(forbidden).not.toContain(recipe.title);
      if (query === "Dairy-free dinner") await expect(page.locator(".chef-answer")).toContainText("Diet not verified: dairy free");
    }
  }
  expect(await (await request.get("/api/kitchen")).json()).toEqual(kitchenBefore);
  expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(catalogBefore);
});

test("no-oven requests use reviewed equipment and reject unknown requirements before generation", async ({ page, request }) => {
  const kitchenBefore = await (await request.get("/api/kitchen")).json();
  const endpoint = "/api/admin/recipes/metadata";
  const reviewCatalog = await (await request.get(endpoint)).json();
  // Keep equipment reviews on the dedicated metadata fixture so shared catalog
  // state cannot change the baseline Tomato Rice equipment checks in other tests.
  const entry = reviewCatalog.entries.find((row: { recipeId: string }) => row.recipeId === "fixture-eggplant");
  const fields = ["coreDinner", "dinnerRole", "diets.vegan", "diets.vegetarian", "diets.gluten_free", "diets.low_carb", "totalMinutes", "equipment", "servings", "ingredients"];
  const metadata: RecipeMetadata = {
    revision: 1, sourceContentHash: entry.contentHash, coreDinner: false, dinnerRole: "unknown",
    diets: { vegan: "unknown", vegetarian: "unknown", gluten_free: "unknown", low_carb: "unknown" },
    totalMinutes: null, equipment: ["Stovetop"],
    provenance: Object.fromEntries(fields.map((field) => [field, { basis: "curator_assessment", evidence: "Synthetic fixture review: eggplant and tomatoes simmer on the stovetop; unsupported facts remain unknown." }])),
    reviewedBy: "Automated request-parser fixture review", reviewedAt: "2026-10-22T09:00:00.000Z",
  };
  expect((await request.post(endpoint, { data: { entries: [{ recipeId: entry.recipeId, reviewed: true, metadata }] } })).ok()).toBeTruthy();
  const catalogBefore = await (await request.get("/api/recipes/catalog")).json();
  for (const unavailable of [false, true]) {
    await control({ unavailable, resetCalls: true });
    const answer = await ask(page, "Dinner without an oven");
    expect(answer.generation).toBe(unavailable ? "catalog_fallback" : "ai");
    expect(answer.recipes.length).toBeGreaterThan(0);
    expect(answer.recipes.some((recipe: Recipe) => recipe.id === entry.recipeId)).toBe(true);
    for (const recipe of answer.recipes) {
      const equipment = answer.metadataByRecipeId[recipe.id]?.equipment;
      expect(equipment).not.toBeNull();
      expect(Array.isArray(equipment)).toBe(true);
      expect(equipment.map((name: string) => name.toLowerCase())).not.toContain("oven");
    }
    await expect(page.locator(".chef-answer")).toContainText("Recipes without reviewed equipment requirements were excluded");
    const found = await (await request.get("/api/recipes?q=Dinner%20without%20an%20oven")).json();
    expect(found.recipes.map((recipe: Recipe) => recipe.id).sort()).toEqual(answer.recipes.map((recipe: Recipe) => recipe.id).sort());
  }
  await control({ resetCalls: true });
  const unknown = await ask(page, "Make Cheese Pasta without an oven");
  expect(unknown.outcome).toBe("constraints_unsatisfied");
  expect(unknown.recipes).toEqual([]);
  await expect(page.locator(".chef-answer")).toContainText("equipment list is not verified");
  const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: Array<{ path: string }> };
  expect(status.calls.filter((call) => call.path === "/api/chat")).toHaveLength(0);
  expect(await (await request.get("/api/kitchen")).json()).toEqual(kitchenBefore);
  expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(catalogBefore);
});

test("named vegan adaptations remain separate from unchanged source and respect saved exclusions", async ({ page, request }) => {
  const before = await (await request.get("/api/recipes/catalog")).json();
  const original = before.recipes.find((recipe: { id: string }) => recipe.id === "fixture-cheese-pasta");
  const answer = await ask(page, "Make Cheese Pasta vegan");
  expect(answer.recipes).toEqual([original]);
  expect(answer.chefChanges).toHaveLength(1);
  await expect(page.locator(".chef-answer")).toContainText("original recipe is unchanged");
  await page.getByRole("button", { name: "View Cheese Pasta", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText("plant-based cheese substitute");
  await expect(drawer).toContainText("Stir in the cheese.");
  await page.getByRole("button", { name: "Close recipe", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Diet", { exact: false }).selectOption("Vegan");
  const blocked = await ask(page, "Make Cheese Pasta vegan");
  expect(blocked.outcome).toBe("constraints_unsatisfied");
  expect(blocked.recipes).toEqual([]);
  await expect(page.getByRole("button", { name: "View Cheese Pasta", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose for tonight: Cheese Pasta", exact: true })).toHaveCount(0);
  expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(before);
});

test.describe("planning directly from Chef", () => {
  const date = "2026-10-23";
  const emptyKitchen = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: false });
  const readKitchen = async (request: APIRequestContext) => (await request.get("/api/kitchen")).json();
  async function saveKitchen(request: APIRequestContext, state: KitchenState) {
    const current = await readKitchen(request);
    const response = await request.put("/api/kitchen", { data: { revision: current.revision, state } });
    expect(response.ok()).toBeTruthy();
  }
  async function openSelection(page: Page, change = false) {
    await page.goto("/");
    await page.getByRole("button", { name: "Plan", exact: true }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: `${change ? "Change" : "Choose"} dinner Fri, Oct 23`, exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: change ? "Choosing a replacement for Fri, Oct 23" : "Choosing dinner for Friday, October 23." })).toBeVisible();
  }
  test.beforeEach(async ({ page, request }) => {
    await page.clock.install({ time: new Date("2026-10-22T12:00:00+03:00") });
    await saveKitchen(request, emptyKitchen());
  });

  test("instant picks add to the chosen day without a Chef request", async ({ page, request }) => {
    await openSelection(page);
    await expect(page.locator(".recipe-card")).toHaveCount(3);
    const title = await page.locator(".recipe-card").first().locator(".recipe-title-button").innerText();
    await page.getByRole("button", { name: `Choose for Friday: ${title}`, exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ask Chef", exact: true })).toBeVisible();
    await expect.poll(async () => (await readKitchen(request)).state.meals[date]?.title).toBe(title);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: unknown[] };
    expect(status.calls).toEqual([]);
  });

  test("Chef defaults to today and preserves an explicitly chosen dinner day", async ({ page, request }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Ask Chef", exact: true })).toBeVisible();
    await expect(page.getByLabel("Dinner day", { exact: true })).toHaveValue("2026-10-22");
    if (!(await page.getByLabel("Dinner day", { exact: true }).isVisible())) await page.locator(".dinner-context > summary").click();
    await page.getByLabel("Dinner day", { exact: true }).fill(date);
    const title = await page.locator(".recipe-card").first().locator(".recipe-title-button").innerText();
    await page.getByRole("button", { name: `Choose for Friday: ${title}`, exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => (await readKitchen(request)).state.meals[date]?.title).toBe(title);
    await expect(page.getByRole("status").filter({ hasText: "Dinner saved for" })).toBeVisible();
  });

  test("a selected day stays visible and Chef results add directly without opening a recipe", async ({ page, request }) => {
    await openSelection(page);
    await page.getByRole("button", { name: "Browse recipes", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Choosing dinner for Friday, October 23." })).toBeVisible();
    await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
    const answer = await submitChef(page, "Tomato Rice");
    expect(answer.generation).toBe("ai");
    await expect(page.getByRole("button", { name: "Plan the week", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Choose for Friday: Tomato Rice", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ask Chef", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => Object.keys((await readKitchen(request)).state.meals)).toEqual([date]);
    const saved = (await readKitchen(request)).state as KitchenState;
    expect(saved.meals[date].recipe).toEqual(answer.recipes[0]);
    expect(saved.pantry).toEqual([]);
    expect(saved.shoppingChecked).toEqual({});
    await page.reload();
    await page.getByRole("button", { name: "Plan", exact: true }).filter({ visible: true }).first().click();
    await expect(page.locator(".day-card.filled")).toHaveCount(1);
    await expect(page.locator(".day-card.filled")).toContainText("Tomato Rice");
  });

  test("canceling a day selection cancels its pending Chef request and clears the target day", async ({ page, request }) => {
    await control({ mode: "hold" });
    await openSelection(page);
    await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Tomato Rice");
    await page.getByRole("button", { name: "Find my dinner", exact: true }).click();
    await expect.poll(async () => (await (await fetch(`${modelURL}/__test/control`)).json() as { pending: number }).pending).toBe(1);
    const aborted = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/chef"));
    await page.getByRole("button", { name: "Cancel selection", exact: true }).click();
    await aborted;
    await control({ release: true });
    await expect(page.getByRole("heading", { name: "Weekly plan", exact: true })).toBeVisible();
    expect((await readKitchen(request)).state.meals).toEqual({});
    await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
    await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
    await expect(page.getByRole("button", { name: "Cancel selection", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Choose for tonight:/ }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^Choose for Friday:/ })).toHaveCount(0);
  });

  test("direct Chef replacement still requires confirmation and preserves other dinners", async ({ page, request }) => {
    const catalog = await (await request.get("/api/recipes/catalog")).json() as { recipes: Recipe[] };
    const original = catalog.recipes.find((recipe) => recipe.id === "fixture-tomato-rice")!;
    const kitchen = emptyKitchen();
    kitchen.meals[date] = { id: "saved-friday", date, recipeId: original.id, recipe: original, title: original.title, baseServings: 2, servings: 2, batches: 1, locked: false, status: "planned", ingredientOverrides: {} };
    kitchen.meals["2026-10-19"] = { ...kitchen.meals[date], id: "saved-monday", date: "2026-10-19", locked: true };
    await saveKitchen(request, kitchen);
    await openSelection(page, true);
    await submitChef(page, "Cheese Pasta");
    await page.getByRole("button", { name: "Choose for Friday: Cheese Pasta", exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "Replace dinner", exact: true });
    await expect(confirmation).toBeVisible();
    expect((await readKitchen(request)).state).toEqual(kitchen);
    await confirmation.getByRole("button", { name: "Keep current dinner", exact: true }).click();
    await expect(confirmation).toHaveCount(0);
    await page.getByRole("button", { name: "Choose for Friday: Cheese Pasta", exact: true }).click();
    await confirmation.getByRole("button", { name: "Replace dinner", exact: true }).click();
    await expect.poll(async () => (await readKitchen(request)).state.meals[date]?.recipeId).toBe("fixture-cheese-pasta");
    expect((await readKitchen(request)).state.meals["2026-10-19"]).toEqual(kitchen.meals["2026-10-19"]);
    expect(await (await request.get("/api/recipes/catalog")).json()).toEqual(catalog);
  });
});

test("a pending Chef request can be canceled without displaying its late answer", async ({ page }) => {
  await control({ mode: "hold" });
  await page.goto("/");
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  const draft = page.getByRole("textbox", { name: "Dinner request", exact: true });
  await draft.fill("Tomato Rice");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/ }).click();
  await expect.poll(async () => (await (await fetch(`${modelURL}/__test/control`)).json() as { pending: number }).pending).toBe(1);
  await expect(draft).toHaveValue("");
  const aborted = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/chef"));
  await page.getByRole("button", { name: "Cancel request", exact: true }).click();
  await aborted;
  await control({ release: true });
  await expect(page.getByRole("button", { name: "Find my dinner" })).toBeEnabled();
  await expect(draft).toHaveValue("Tomato Rice");
  await expect(page.locator(".chef-answer")).toHaveCount(0);
});

test("Chef waits for a failed pantry save to recover and retries the original question with the saved revision", async ({ page, request }) => {
  await saveKitchen(request, { ...emptyKitchen(), migratedLegacy: true });
  await page.route("**/api/kitchen/commands", route => route.fulfill({ status: 503, json: { error: { message: "Temporary save failure" } } }), { times: 1 });
  const submissions: unknown[] = [];
  page.on("request", req => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/chef") submissions.push(req.postDataJSON());
  });
  await page.goto("/");
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  await page.getByRole("button", { name: "+ Add ingredient", exact: true }).click();
  await page.getByRole("textbox", { name: "Ingredient name", exact: true }).fill("rice");
  await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
  await page.getByRole("button", { name: "Confirm ingredients", exact: true }).click();
  await expect(page.locator(".save-indicator")).toHaveText("Save failed");

  const question = "What can I cook with rice?";
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill(question);
  await page.getByRole("button", { name: "Find my dinner", exact: true }).click();
  await expect(page.getByText(/Finish saving your kitchen before asking Chef/)).toBeVisible();
  expect(submissions).toEqual([]);

  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  const kitchen = await saved(request);
  expect(kitchen.state?.pantry).toMatchObject([{ name: "rice" }]);
  expect(submissions).toEqual([]);
  await page.getByRole("button", { name: "Retry Chef", exact: true }).click();
  await expect(page.locator(".chef-answer .chef-request")).toHaveText(question);
  expect(submissions).toMatchObject([{ query: question, pantry: [{ name: "rice" }], context: { kitchenRevision: kitchen.revision } }]);
  expect(await saved(request)).toEqual(kitchen);
});

test("a new pantry context and request replace an older pending Chef result", async ({ page }) => {
  await control({ mode: "hold" });
  await page.goto("/");
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/ }).click();
  await expect.poll(async () => (await (await fetch(`${modelURL}/__test/control`)).json() as { pending: number }).pending).toBe(1);
  await page.getByRole("button", { name: /Pantry/ }).filter({ visible: true }).first().click();
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient", exact: true }).fill("beans");
  await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Garlic Beans");
  const response = page.waitForResponse((response) => response.url().endsWith("/api/chef") && response.request().postDataJSON()?.query === "Garlic Beans");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/ }).click();
  await control({ release: true });
  expect((await (await response).json()).recommendations[0].recipeId).toBe("fixture-vegan-beans");
  await expect(page.getByRole("button", { name: "View Garlic Beans", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "View Tomato Rice", exact: true })).toHaveCount(0);
});

test("expired and depleted same-name pantry rows never enter the Chef request or model prompt", async ({ page, request }) => {
  await page.clock.install({ time: new Date("2026-10-22T12:00:00+03:00") });
  const current = await (await request.get("/api/kitchen")).json();
  const pantry = [{ id: "expired-rice", name: "rice", measure: "500 g", useBy: "2026-10-21" }, { id: "available-rice", name: "rice", measure: "100 g", useBy: "2026-10-23" }, { id: "depleted-rice", name: "rice", measure: "0 g" }];
  expect((await request.put("/api/kitchen", { data: { revision: current.revision, state: { schemaVersion: 2, pantry, meals: {}, shoppingChecked: {}, migratedLegacy: false } } })).ok()).toBeTruthy();
  const outgoing = page.waitForRequest((request) => request.url().endsWith("/api/chef") && request.method() === "POST");
  const answer = await ask(page, "Tomato Rice");
  expect(answer.generation).toBe("ai");
  expect((await outgoing).postDataJSON().pantry).toEqual([{ name: "rice", quantity: "100 g" }]);
  const status = await (await fetch(`${modelURL}/__test/control`)).json() as { calls: Array<{ path: string; body: { messages?: Array<{ role: string; content: string }> } }> };
  const chat = status.calls.find((call) => call.path === "/api/chat");
  expect(chat).toBeTruthy();
  const prompt = chat!.body.messages!.find((message) => message.role === "user")!.content;
  expect(JSON.parse(prompt.slice(prompt.lastIndexOf("\n\n") + 2)).pantry).toEqual([{ name: "rice", quantity: "100 g" }]);
  expect((await (await request.get("/api/kitchen")).json()).state.pantry).toEqual(pantry);
});

test("a new day hides yesterday's Chef answer and excludes stock that has just passed its use-by date", async ({ page, request }) => {
  await page.clock.install({ time: new Date("2026-10-22T23:59:45+03:00") });
  const current = await (await request.get("/api/kitchen")).json();
  const state = { schemaVersion: 2, pantry: [{ id: "rice", name: "rice", measure: "200 g", useBy: "2026-10-22" }], meals: {}, shoppingChecked: {}, migratedLegacy: false };
  expect((await request.put("/api/kitchen", { data: { revision: current.revision, state } })).ok()).toBeTruthy();
  const answer = await ask(page, "Tomato Rice");
  expect(answer.recommendations[0].pantryMatch).toEqual(["rice"]);
  await expect(page.locator(".chef-answer")).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(page.locator(".chef-answer")).toHaveCount(0);
  const outgoing = page.waitForRequest((request) => request.url().endsWith("/api/chef") && request.method() === "POST");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/ }).click();
  expect((await outgoing).postDataJSON().pantry).toEqual([]);
  await expect(page.locator(".chef-answer")).toBeVisible();
  expect((await (await request.get("/api/kitchen")).json()).state.pantry).toEqual(state.pantry);
});

test("changing the pantry cancels a pending Chef request even without starting a replacement", async ({ page }) => {
  await control({ mode: "hold" });
  await page.goto("/");
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Tomato Rice");
  await page.getByRole("button", { name: /^(Find my dinner|Update dinner ideas)$/ }).click();
  await expect.poll(async () => (await (await fetch(`${modelURL}/__test/control`)).json() as { pending: number }).pending).toBe(1);
  const failed = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/chef"));
  await page.getByRole("button", { name: /Pantry/ }).filter({ visible: true }).first().click();
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient", exact: true }).fill("unique test beans");
  await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
  await failed;
  await control({ release: true });
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await page.getByRole("button", { name: "Ask Chef", exact: true }).click();
  await expect(page.getByRole("button", { name: "Find my dinner" })).toBeEnabled();
  await expect(page.locator(".chef-answer")).toHaveCount(0);
});
