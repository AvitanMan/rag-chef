import { kitchenBackup } from "./app-alerts";
import { isKitchenWrite, kitchenWriteRevision } from "./kitchen-requests";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import { openPantryAdd, showPantryBatches } from "./pantry-helpers";

const emptyState = (): KitchenState => ({ schemaVersion: 2, pantry: [], meals: {}, shoppingChecked: {}, migratedLegacy: false });
async function readKitchen(request: APIRequestContext) { return (await request.get("/api/kitchen")).json(); }
async function saveFixture(request: APIRequestContext, state: ReturnType<typeof emptyState>) {
  const current = await readKitchen(request);
  const result = await request.put("/api/kitchen", { data: { revision: current.revision, state } });
  expect(result.ok()).toBeTruthy();
}
async function navigate(page: Page, name: string) {
  await page.getByRole("button", { name: new RegExp(name) }).filter({ visible: true }).first().click();
  if (name === "Pantry") await showPantryBatches(page);
}

test.beforeEach(async ({ request }) => {
  await saveFixture(request, emptyState());
});

test("old starter recipes recover a browser plan without becoming catalog choices", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-12T12:00:00+02:00"));
  await page.addInitScript(() => localStorage.setItem("rag-chef-prototype-v1", JSON.stringify({
    plan: { Mon: "local-lemon-pasta", Tue: "local-chickpea-skillet", Wed: "local-rice-bowl", Thu: "fixture-tomato-rice" },
  })));
  // With no saved kitchen available the app recovers the old browser plan.
  await page.route("**/api/kitchen", route => route.fulfill({ status: 503 }));
  await page.goto("/");
  await navigate(page, "Plan");
  await expect(page.locator(".day-recipe-title")).toHaveText([
    "Lemon Garlic Pantry Pasta", "Tomato Chickpea Skillet", "Golden Chicken Rice Bowl", "Tomato Rice",
  ]);
  await navigate(page, "Recipes");
  await expect(page.getByRole("button", { name: "Tomato Rice", exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search recipes" }).fill("Golden Chicken Rice Bowl");
  await expect(page.getByText("No recipes match.", { exact: true })).toBeVisible();
});

test("a stale Plan amount edit cannot overwrite a replacement dinner saved by another tab", async ({ page, request }) => {
  const today = "2026-11-12";
  await page.clock.setFixedTime(new Date("2026-11-12T12:00:00+02:00"));
  const catalog = await (await request.get("/api/recipes/catalog")).json();
  const recipe = catalog.recipes.find((row: { id: string }) => row.id === "fixture-tomato-rice");
  expect(recipe).toBeTruthy();
  const dinner = { id: "plan-original", date: today, recipeId: recipe.id, recipe, title: recipe.title,
    baseServings: 2, servings: 2, batches: 1, ingredientOverrides: {}, locked: false, status: "planned" as const };
  await saveFixture(request, { ...emptyState(), migratedLegacy: true, meals: { [today]: dinner } });
  await page.goto("/"); await navigate(page, "Plan");
  const servings = page.locator(".day-card.filled").getByRole("spinbutton", { name: /^Servings / });
  await expect(servings).toHaveValue("2");
  await expect(page.locator(".save-indicator")).toHaveText("Saved");
  const current = await readKitchen(request);
  const replacement = { ...dinner, id: "plan-replacement", title: "Replacement dinner", servings: 6 };
  // A competing save after the preview refresh must still be rejected by Kitchen.
  await page.route("**/api/kitchen/commands", async route => {
    await saveFixture(request, { ...current.state, meals: { [today]: replacement } });
    await route.continue();
  }, { times: 1 });
  const rejected = page.waitForResponse(response => isKitchenWrite(response.request()));
  await servings.fill("4");
  await page.getByRole("button", { name: "Save portions" }).click();
  expect((await rejected).status()).toBe(409);
  const saved = await readKitchen(request);
  expect(saved.revision).toBe(current.revision + 1);
  await expect(page.locator(".save-indicator")).toHaveText("Save conflict");
  expect(await readKitchen(request)).toEqual(saved);
  await page.getByRole("button", { name: "Load saved version", exact: true }).click();
  await expect(page.locator(".day-card.filled")).toContainText("Replacement dinner");
  await expect(servings).toHaveValue("6");
  expect((await readKitchen(request)).state.meals[today]).toEqual(replacement);
});

test("zero stock is unavailable and removing duplicate names preserves the other ID", async ({ page, request }) => {
  await saveFixture(request, { ...emptyState(), pantry: [{ id: "rice-zero", name: "rice", measure: "0 g" }, { id: "rice-positive", name: "rice", measure: "400 g" }, { id: "tomato-zero", name: "tomato", measure: "0" }] });
  await page.goto("/"); await navigate(page, "Plan");
  await navigate(page, "Recipes");
  await page.getByRole("searchbox", { name: "Search recipes" }).fill("Tomato Rice");
  await expect(page.locator(".recipe-card .recipe-pantry-fit p").filter({ hasText: /^Have:/ })).toHaveText("Have: rice");
  await expect(page.locator(".recipe-card .recipe-pantry-fit p").filter({ hasText: /^Missing:/ })).toHaveText("Missing: tomato");
  await navigate(page, "Pantry");
  await page.getByRole("button", { name: "Remove rice", exact: true }).first().click();
  await expect.poll(async () => (await readKitchen(request)).state.pantry.map((row: { id: string }) => row.id)).toEqual(["rice-positive", "tomato-zero"]);
  await page.getByRole("textbox", { name: "Available rice", exact: true }).fill("0 g");
  await navigate(page, "Recipes");
  await expect(page.locator(".recipe-card .recipe-pantry-fit p").filter({ hasText: /^Have:/ })).toHaveText("Have: No food ingredients matched yet.");
  await expect(page.locator(".recipe-card .recipe-pantry-fit p").filter({ hasText: /^Missing:/ })).toHaveText("Missing: rice, tomato");
});

test("allergy aliases and diet conflicts agree across browsing, planning and Chef", async ({ page, request }) => {
  await page.goto("/"); await navigate(page, "Plan");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Diet", { exact: false }).selectOption("Vegan");
  await page.getByRole("textbox", { name: "Allergies", exact: true }).fill("milk, peanut");
  await navigate(page, "Recipes");
  const cards = page.locator(".recipe-card");
  await expect(cards.filter({ hasText: "Garden Soup" })).toContainText("Diet not verified");
  await expect(cards.filter({ hasText: "Cheese Pasta" })).toHaveCount(0);
  await expect(cards.filter({ hasText: "Peanut Noodles" })).toHaveCount(0);
  await expect(cards.filter({ hasText: "Salmon Bowl" })).toHaveCount(0);
  await navigate(page, "Plan");
  await page.getByRole("button", { name: "Fill empty days" }).click();
  await page.getByRole("dialog", { name: "Review dinners" }).getByRole("button", { name: "Apply dinners" }).click();
  await expect.poll(async () => Object.values((await readKitchen(request)).state.meals).length).toBeGreaterThan(0);
  const titles = Object.values((await readKitchen(request)).state.meals).map((meal) => (meal as { title: string }).title);
  expect(titles).not.toContain("Cheese Pasta");
  expect(titles).not.toContain("Peanut Noodles");
  expect(titles).not.toContain("Salmon Bowl");
  const chef = await request.post("/api/chef", { data: { query: "Tomato Rice", pantry: [], provider: "ollama", profile: { diet: ["Vegan"], allergies: ["milk", "peanut"], equipment: [] } } });
  expect(chef.ok()).toBeTruthy();
  const answer = await chef.json();
  const chefTitles = answer.recipes.map((recipe: { title: string }) => recipe.title);
  for (const excluded of ["Cheese Pasta", "Peanut Noodles", "Salmon Bowl"]) expect(chefTitles).not.toContain(excluded);
  expect(answer.recipes[0].title).toBe("Tomato Rice");
});

test("Chef submits all saved allergies and excludes an allergen at the end of a full preference list", async ({ page, request }) => {
  const allergies = [...Array.from({ length: 99 }, (_, index) => `excluded food ${index}`), "peanut"];
  const cookingProfile = { version: 1 as const, allergies, diet: "No restriction", dislikes: [], skillLevel: "Confident beginner", budget: "Medium", equipment: ["Oven", "Stovetop"] };
  await saveFixture(request, { ...emptyState(), cookingProfile });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Dinner request", exact: true }).fill("Recommend Peanut Noodles");
  const responding = page.waitForResponse(response => response.url().endsWith("/api/chef") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Find my dinner", exact: true }).click();
  const response = await responding;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON().profile.allergies).toEqual(allergies);
  const answer = await response.json();
  expect(answer.retrieval.allergyExcludedCount).toBe(1);
  expect(answer.recommendations).toEqual([]);
  expect(answer.recipes).toEqual([]);
  expect((await readKitchen(request)).state.cookingProfile).toEqual(cookingProfile);
});

test("backup restore previews changes and rejects invalid files without changing saved state", async ({ page, request }) => {
  await page.goto("/"); await navigate(page, "Plan");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const before = await readKitchen(request);
  const section = kitchenBackup(page);
  const file = section.getByLabel("Restore backup file", { exact: true });
  await file.setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"backupVersion":99}') });
  const error = section.getByRole("alert");
  await expect(error).toHaveText("This backup format is not supported.");
  expect(await readKitchen(request)).toEqual(before);
  const restored = { ...emptyState(), pantry: [{ id: "restored-rice", name: "rice", measure: "300 g" }] };
  await file.setInputFiles({ name: "kitchen.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ backupVersion: 1, exportedAt: "2026-10-22T09:00:00.000Z", state: restored })) });
  const preview = section.getByRole("region", { name: "Backup preview" });
  await expect(preview).toContainText("Backup: 1 pantry row,");
  await expect(error).toHaveCount(0);
  expect(await readKitchen(request)).toEqual(before);
  await expect(preview).toContainText("This older backup has no cooking preferences");
  await expect(preview.getByRole("button", { name: "Replace kitchen with backup" })).toBeDisabled();
  await preview.getByRole("checkbox", { name: "I reviewed the cooking preferences, including allergies and equipment." }).check();
  await preview.getByRole("button", { name: "Replace kitchen with backup" }).click();
  await expect.poll(async () => (await readKitchen(request)).state.pantry).toEqual(restored.pantry);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup", exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toMatch(/\.json$/);
  await page.reload(); await navigate(page, "Plan");
  await navigate(page, "Pantry");
  await expect(page.getByRole("textbox", { name: "Available rice", exact: true })).toHaveValue("300 g");
});

test("another tab draft can be reviewed and recovered without deleting its original", async ({ page, request }) => {
  const document = await readKitchen(request);
  const key = "rag-chef-kitchen-v2:draft:another-tab";
  const draft = { ...emptyState(), pantry: [{ id: "recovery-beans", name: "beans", measure: "400 g" }] };
  await page.addInitScript(({ key, draft, revision }) => {
    localStorage.setItem(key, JSON.stringify({ revision, state: draft, dirty: true, updatedAt: "2026-10-22T09:00:00.000Z", reason: "edit" }));
  }, { key, draft, revision: document.revision });
  await page.goto("/"); await navigate(page, "Plan");
  await page.getByText(/Unsaved kitchens found/).click();
  await expect(page.locator(".recovery-candidate")).toContainText("1 pantry rows");
  await page.getByRole("button", { name: "Recover this draft" }).click();
  await expect.poll(async () => (await readKitchen(request)).state.pantry).toEqual(draft.pantry);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).not.toBeNull();
});

test("catalog read failure has an explicit recovery action", async ({ page }) => {
  let failed = false;
  await page.route("**/api/recipes/catalog", async (route) => {
    if (!failed) { failed = true; await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Test storage unavailable" }) }); }
    else await route.continue();
  });
  await page.goto("/"); await navigate(page, "Plan");
  await expect(page.getByRole("button", { name: "Retry catalog" })).toBeVisible();
  await page.getByRole("button", { name: "Retry catalog" }).click();
  await page.getByRole("button", { name: /Recipes/ }).filter({ visible: true }).first().click();
  await expect(page.locator(".recipe-card")).toHaveCount(8);
});

test("offline pantry edits survive closing the tab and can be explicitly recovered after reconnecting", async ({ page, context, request }) => {
  await page.goto("/"); await navigate(page, "Plan");
  await navigate(page, "Pantry");
  await context.setOffline(true);
  await openPantryAdd(page);
  await page.getByRole("textbox", { name: "New pantry ingredient", exact: true }).fill("beans");
  await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
  await page.getByRole("textbox", { name: "Available beans", exact: true }).fill("400 g");
  await page.getByRole("textbox", { name: "Available beans", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("rag-chef-kitchen-v2:draft:") && JSON.parse(localStorage.getItem(key)!).state.pantry.some((row: { name: string; measure: string }) => row.name === "beans" && row.measure === "400 g")))).toBeTruthy();
  await page.close();
  await context.setOffline(false);
  const reopened = await context.newPage();
  await reopened.goto("/");
  await reopened.getByText(/Unsaved kitchens found/).click();
  await reopened.getByRole("button", { name: "Recover this draft", exact: true }).first().click();
  await expect.poll(async () => (await readKitchen(request)).state.pantry.map((stock: { name: string; measure: string }) => ({ name: stock.name, measure: stock.measure }))).toEqual([{ name: "beans", measure: "400 g" }]);
  await navigate(reopened, "Pantry");
  await expect(reopened.getByRole("textbox", { name: "Available beans", exact: true })).toHaveValue("400 g");
});

test("two tabs expose a revision conflict and keep server and browser versions until a choice", async ({ page, context, request }) => {
  await page.goto("/"); await navigate(page, "Pantry");
  const other = await context.newPage();
  let releaseWrite = () => {};
  const heldWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  let writeStarted = () => {};
  const writing = new Promise<void>(resolve => { writeStarted = resolve; });
  let otherRevision: number | undefined;
  try {
    await other.goto("/"); await navigate(other, "Pantry");
    await expect(other.locator(".save-indicator")).toHaveText("Saved");
    // Hold a genuine unsaved edit while the first tab saves from the same revision.
    // Clean tabs now refresh automatically, so sequential edits should not conflict.
    await other.route("**/api/kitchen**", async route => {
      if (isKitchenWrite(route.request())) {
        otherRevision = kitchenWriteRevision(route.request());
        writeStarted(); await heldWrite;
      }
      await route.continue();
    });
    await openPantryAdd(other);
    await other.getByRole("textbox", { name: "New pantry ingredient", exact: true }).fill("beans");
    await other.getByRole("button", { name: "Add to pantry", exact: true }).click();
    await writing;
    const pageWrite = page.waitForRequest(request => isKitchenWrite(request));
    await openPantryAdd(page);
    await page.getByRole("textbox", { name: "New pantry ingredient", exact: true }).fill("rice");
    await page.getByRole("button", { name: "Add to pantry", exact: true }).click();
    expect(kitchenWriteRevision(await pageWrite)).toBe(otherRevision);
    await expect.poll(async () => (await readKitchen(request)).state.pantry.map((stock: { name: string }) => stock.name)).toEqual(["rice"]);
    const conflictResponse = other.waitForResponse(response => isKitchenWrite(response.request()));
    releaseWrite();
    expect((await conflictResponse).status()).toBe(409);
    await expect(other.getByRole("button", { name: "Load saved version", exact: true })).toBeVisible();
    expect((await readKitchen(request)).state.pantry.map((stock: { name: string }) => stock.name)).toEqual(["rice"]);
    expect(await other.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith("rag-chef-kitchen-v2:draft:") && JSON.parse(localStorage.getItem(key)!).state.pantry.some((stock: { name: string }) => stock.name === "beans")))).toBeTruthy();
    await other.getByRole("button", { name: "Load saved version", exact: true }).click();
    await showPantryBatches(other);
    await expect(other.getByRole("textbox", { name: "Available rice", exact: true })).toBeVisible();
    await expect(other.getByRole("textbox", { name: "Available beans", exact: true })).toHaveCount(0);
  } finally { releaseWrite(); await other.close(); }
});
