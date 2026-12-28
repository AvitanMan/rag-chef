import { planChatAlert } from "./app-alerts";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addDateDays, createPlannedMeal, weekStart } from "../../../app/lib/kitchen-state";
import type { KitchenState } from "../../../app/lib/kitchen-types";
import type { Recipe } from "../../../app/lib/recipe-types";
import { saved, navigate } from "./pending-kitchen-outbox";

const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jerusalem" }).format(new Date());
// A future week makes silently using today's date observable every day these tests run.
const monday = addDateDays(weekStart(today), 7);
const tuesday = addDateDays(monday, 1), wednesday = addDateDays(monday, 2), thursday = addDateDays(monday, 3);
const friday = addDateDays(monday, 4), saturday = addDateDays(monday, 5);

async function openNextWeekChat(page: Page) {
  await navigate(page, "Plan");
  await page.getByRole("button", { name: "Next week" }).click();
  if (await page.getByRole("button", { name: "Chat with Chef" }).isVisible())
    await page.getByRole("button", { name: "Chat with Chef" }).click();
}

async function openWeek(page: Page, request: APIRequestContext, salmonDate = tuesday) {
  const catalog = await request.get("/api/recipes/catalog");
  expect(catalog.ok()).toBeTruthy();
  const { recipes } = await catalog.json() as { recipes: Recipe[] };
  const recipe = (id: string) => recipes.find(row => row.id === id)!;
  const tomato = createPlannedMeal(monday, recipe("fixture-tomato-rice"));
  const salmon = createPlannedMeal(salmonDate, recipe("fixture-fish-bowl"));
  const locked = { ...createPlannedMeal(wednesday, recipe("fixture-cheese-pasta")), locked: true };
  const state: KitchenState = { schemaVersion: 2, migratedLegacy: true, shoppingChecked: {},
    meals: { [monday]: tomato, [salmonDate]: salmon, [wednesday]: locked },
    pantry: [{ id: "shelf-rice", name: "rice", measure: "300 g", location: "cupboard" },
      { id: "backup-rice", name: "rice", measure: "50 g", location: "freezer" }] };
  const current = await saved(request);
  const put = await request.put("/api/kitchen", { data: { revision: current.revision, state } });
  expect(put.ok(), await put.text()).toBeTruthy();
  await page.goto("/");
  await openNextWeekChat(page);
  const chat = page.getByRole("region", { name: "Plan chat" });
  await expect(chat).toBeVisible();
  const review = chat.getByRole("region", { name: "Proposed changes" });
  const lastAnswer = chat.getByRole("log").locator(".assistant p").last();
  async function send(message: string) {
    await chat.getByRole("textbox", { name: "Message Chef" }).fill(message);
    const reply = page.waitForResponse(r => r.url().endsWith("/api/kitchen/plan-chat/turn") && r.request().method() === "POST");
    await chat.getByRole("button", { name: "Send" }).click();
    const response = await reply;
    expect(response.ok(), await response.text()).toBeTruthy();
    await expect(chat.getByRole("textbox", { name: "Message Chef" })).toHaveValue("");
    return lastAnswer.innerText();
  }
  async function apply() {
    await review.getByRole("button", { name: "Apply changes" }).click();
    await expect(review).toHaveCount(0);
    return saved(request);
  }
  return { chat, review, send, apply, state, recipes, lastAnswer };
}

function displayedSuggestion(message: string, ordinal: number, recipes: Recipe[]) {
  const line = message.split("\n").find(text => text.startsWith(ordinal + ". "));
  const title = line?.slice((ordinal + ". ").length).split(" — ")[0];
  const candidate = recipes.find(recipe => recipe.title === title);
  expect(candidate, "Missing displayed suggestion " + ordinal + ": " + message).toBeDefined();
  return candidate!;
}

test("choose a Chef suggestion from a request for a specific ingredient", async ({ page, request }) => {
  const { send, apply, chat, review, recipes, state } = await openWeek(page, request);
  const before = await saved(request);
  const ideas = await send("Suggest a dinner with rice");
  const first = displayedSuggestion(ideas, 1, recipes);
  expect(first.ingredients).toContainEqual({ name: "rice", measure: "200 g" });
  await send("Use the first one Friday");
  await expect(review).toContainText(friday);
  await expect(review).toContainText("→ " + first.title);
  await send("Make it for three");
  await expect(review).toContainText("3 servings");
  const reviewedChanges = await review.getByRole("listitem").allTextContents();
  // Monday and Tuesday need 400 g of the 350 g in stock. Friday needs another 300 g.
  const explanation = await send("Why does that one fit?");
  expect(explanation).toContain(first.title);
  expect.soft(explanation).toContain("rice 300 g");
  await expect(review.getByRole("listitem")).toHaveText(reviewedChanges);
  await expect(review).toContainText("rice: 50 g → 350 g");
  expect(await saved(request)).toEqual(before);
  const after = await apply();
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state?.meals[friday]).toMatchObject({ recipeId: first.id, servings: 3 });
  expect(after.state?.meals[monday]).toEqual(state.meals[monday]);
  const close = chat.getByRole("button", { name: "Close Plan chat" });
  if (await close.isVisible()) await close.click();
  await navigate(page, "Shopping");
  await expect(page.getByRole("checkbox", { name: "Bought rice 350 g", exact: true })).toBeVisible();
});

test("explain the second Friday suggestion and keep that dish through a three-serving replacement", async ({ page, request }) => {
  const { send, apply, review, recipes, lastAnswer } = await openWeek(page, request, friday);
  const before = await saved(request);
  const control = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
  await request.post(control, { data: { resetCalls: true } });
  const ideas = await send("Suggest dinners for Friday");
  const second = displayedSuggestion(ideas, 2, recipes);
  await send("Why does the second one fit?");
  await expect(lastAnswer).toContainText(second.title);
  await expect(lastAnswer).toContainText(friday);
  expect((await (await request.get(control)).json()).calls).toHaveLength(0);
  await send("Use that one Friday");
  await expect(review).toContainText(friday);
  await expect(review).toContainText("Salmon Bowl → " + second.title);
  await send("Make it for three");
  await expect(review).toContainText(second.title + " (3 servings)");
  expect(await saved(request)).toEqual(before);
  const after = await apply();
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state?.meals[friday]).toMatchObject({ recipeId: second.id, servings: 3 });
});

test("reopening an applied dinner keeps its chosen night and portions", async ({ page, request }, testInfo) => {
  const { send, apply, review } = await openWeek(page, request);
  const before = await saved(request);
  expect(await send("Suggest dinners for Friday")).toContain(friday);
  await send("Use Tomato Rice on Saturday");
  await send("Make it for three");
  const question = "Why does that one fit?";
  const proposed = await send(question);
  expect(proposed).toContain("Tomato Rice for " + saturday);
  expect(proposed).toContain("rice 300 g");
  expect(await saved(request)).toEqual(before);
  if (testInfo.project.name === "mobile") {
    await page.route("**/api/kitchen/plan-chat/apply", async route => {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      await route.abort("failed");
    }, { times: 1 });
    await review.getByRole("button", { name: "Apply changes" }).click();
    await expect(planChatAlert(page)).toContainText("unconfirmed");
    await page.reload();
    await openNextWeekChat(page);
    await review.getByRole("button", { name: "Check save" }).click();
    await expect(review).toHaveCount(0);
  } else {
    await apply();
  }
  const applied = await saved(request);
  expect(applied.revision).toBe(before.revision + 1);
  expect(applied.state?.meals[saturday]).toMatchObject({ recipeId: "fixture-tomato-rice", servings: 3 });

  await page.reload();
  await openNextWeekChat(page);
  const resumed = await send(question);
  expect(resumed).toContain("Tomato Rice for " + saturday);
  expect(resumed).toContain("rice 300 g");
  await expect(review).toHaveCount(0);
  await send("Make it for four");
  await expect(review).toContainText(saturday + " · Tomato Rice: 3 servings → 4 servings");
  expect(await saved(request)).toEqual(applied);
});

test("an older applied thread asks which night before using a duplicated recipe", async ({ page, request }) => {
  const { send, apply, review } = await openWeek(page, request);
  await send("Move Monday’s dinner to Friday");
  await apply();
  await send("Suggest dinners for Friday");
  await send("Use Tomato Rice on Saturday");
  await send("Make it for three");
  const applied = await apply();
  const fridayDinner = applied.state!.meals[friday];
  const saturdayDinner = applied.state!.meals[saturday];
  expect(fridayDinner).toMatchObject({ recipeId: "fixture-tomato-rice", servings: 2 });
  expect(saturdayDinner).toMatchObject({ recipeId: fridayDinner.recipeId, servings: 3 });

  // Older threads kept the real Apply message, recipe and suggestion date, but no saved dinner ID.
  const key = "rag-chef:plan-chat:v1:" + monday;
  expect(await page.evaluate(key => {
    const thread = JSON.parse(localStorage.getItem(key)!);
    const confirmedId = thread.context.focusedMealId;
    delete thread.context.focusedMealId;
    localStorage.setItem(key, JSON.stringify(thread));
    return confirmedId;
  }, key)).toBe(saturdayDinner.id);
  await page.reload();
  await openNextWeekChat(page);
  const clarification = await send("Why does that one fit?");
  expect(clarification).toMatch(/which (?:day|night|dinner)|which .+do you mean/i);
  expect(clarification).toContain("Friday (2 servings)");
  expect(clarification).toContain("Saturday (3 servings)");
  await expect(review).toHaveCount(0);
  const answer = await send("Saturday");
  expect(answer).toContain("Tomato Rice for " + saturday);
  expect(answer).toContain("rice 300 g");
  await expect(review).toHaveCount(0);
  await page.reload();
  await openNextWeekChat(page);
  expect(await send("Why that one?")).toContain("Tomato Rice for " + saturday);
  await send("Make it for four");
  await expect(review).toContainText(saturday + " · Tomato Rice: 3 servings → 4 servings");
  expect(await saved(request)).toEqual(applied);
});

test("an unresolved suggestion cannot resize the saved Friday dinner", async ({ page, request }) => {
  const { send, review, lastAnswer } = await openWeek(page, request, friday);
  const before = await saved(request);
  await send("Suggest dinners for Friday");
  await send("Use that one Friday");
  await expect(review).toHaveCount(0);
  await send("Make it for three");
  await expect(lastAnswer).toContainText(/which|choose|specify/i);
  await expect(review).toHaveCount(0);
  expect(await saved(request)).toEqual(before);
});

test("a compound dinner request uses the freshly named suggestion for both days", async ({ page, request }) => {
  const { send, review, apply, recipes } = await openWeek(page, request, friday);
  const before = await saved(request);
  const ideas = await send("Suggest dinners for Friday");
  const second = displayedSuggestion(ideas, 2, recipes);
  await send("Why the first one?");
  await send("Use the second one on Friday and put that one on Saturday");
  await expect(review.getByRole("listitem").filter({ hasText: friday })).toContainText("→ " + second.title);
  await expect(review.getByRole("listitem").filter({ hasText: saturday })).toContainText("→ " + second.title);
  expect(await saved(request)).toEqual(before);
  const after = await apply();
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state?.meals[friday].recipeId).toBe(second.id);
  expect(after.state?.meals[saturday].recipeId).toBe(second.id);
});

for (const reply of ["typed", "clicked"] as const) {
  test(reply + " swap confirmation keeps the portions and weekly shortage for the moved dinner", async ({ page, request }) => {
    const { chat, send, review, apply, state } = await openWeek(page, request);
    const before = await saved(request);
    await send("Move Monday’s dinner to Tuesday and make Tuesday’s dinner for three");
    const choice = chat.getByRole("button", { name: "Swap Tomato Rice and Salmon Bowl" });
    await expect(choice).toBeVisible();
    await expect(review).toHaveCount(0);
    if (reply === "typed") await send("Yes, swap them");
    else await choice.click();
    await expect(review).toContainText("Tomato Rice: " + monday + " → " + tuesday);
    await expect(review).toContainText("Salmon Bowl: " + tuesday + " → " + monday);
    await expect(review).toContainText("Tomato Rice: 2 servings → 3 servings");
    await expect(review).toContainText("rice: 50 g → 150 g");
    expect(await saved(request)).toEqual(before);
    const after = await apply();
    expect(after.revision).toBe(before.revision + 1);
    expect(after.state?.meals[monday]).toMatchObject({ id: state.meals[tuesday].id, servings: 2 });
    expect(after.state?.meals[tuesday]).toMatchObject({ id: state.meals[monday].id, servings: 3 });
    const close = chat.getByRole("button", { name: "Close Plan chat" });
    if (await close.isVisible()) await close.click();
    await navigate(page, "Shopping");
    await expect(page.getByRole("checkbox", { name: "Bought rice 150 g", exact: true })).toBeVisible();
  });
}

test("typed confirmation rejects a swap offered before the other dinner changed", async ({ page, request }) => {
  const { chat, send, review, lastAnswer } = await openWeek(page, request);
  await send("Move Monday’s dinner to Tuesday and make Tuesday’s dinner for three");
  const offered = chat.getByRole("button", { name: "Swap Tomato Rice and Salmon Bowl" });
  await expect(offered).toBeVisible();

  const before = await saved(request);
  const state = before.state!;
  state.meals[tuesday] = createPlannedMeal(tuesday, state.meals[wednesday].recipe!);
  const put = await request.put("/api/kitchen", { data: { revision: before.revision, state } });
  expect(put.ok(), await put.text()).toBeTruthy();
  const replaced = await saved(request);

  await send("Yes, swap them");
  await expect(lastAnswer).toContainText(/your kitchen changed.*current choices/i);
  await expect(offered).toHaveCount(0);
  await expect(review).toHaveCount(0);
  expect(await saved(request)).toEqual(replaced);
});

async function askToAddPurchase(page: Page, request: APIRequestContext) {
  const week = await openWeek(page, request);
  const before = await saved(request);
  await week.send("Move Monday’s dinner to Thursday");
  await week.send("And I bought rice");
  await expect(week.lastAnswer).toContainText(/how much rice/i);
  await expect(week.review).toContainText(monday + " → " + thursday);
  await expect(week.review.getByRole("button", { name: "Apply changes" })).toBeDisabled();
  expect(await saved(request)).toEqual(before);
  return { ...week, before };
}

test("supplying the missing quantity adds the purchase to the reviewed move", async ({ page, request }) => {
  const { send, review, apply, state, before } = await askToAddPurchase(page, request);
  await send("25 g");
  await expect(review).toContainText(monday + " → " + thursday);
  await expect(review).toContainText("purchase of 25 g rice");
  await expect(review).toContainText("rice: 50 g → 25 g");
  expect(await saved(request)).toEqual(before);
  const after = await apply();
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state?.meals[monday]).toBeUndefined();
  expect(after.state?.meals[thursday]?.id).toBe(state.meals[monday].id);
  expect(after.state?.shoppingPurchases).toHaveLength(1);
  expect(after.state?.pantry.filter(batch => batch.name === "rice").map(batch => batch.measure)).toEqual(["300 g", "50 g", "25 g"]);
});

test("keeping the previous proposal drops the unanswered purchase", async ({ page, request }) => {
  const { chat, send, review, apply, state, before } = await askToAddPurchase(page, request);
  const keep = chat.getByRole("button", { name: "Keep previous proposal", exact: true });
  const applyButton = review.getByRole("button", { name: "Apply changes" });
  await keep.click();
  await expect(applyButton).toBeEnabled();
  await page.reload();
  await openNextWeekChat(page);
  await expect(applyButton).toBeEnabled();
  await expect(keep).toHaveCount(0);
  await send("25 g");
  await expect(review).toContainText(monday + " → " + thursday);
  await expect(review.getByRole("listitem").filter({ hasText: /purchase/i })).toHaveCount(0);
  await expect(applyButton).toBeDisabled();
  expect(await saved(request)).toEqual(before);
  await keep.click();
  const after = await apply();
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state?.meals[thursday]?.id).toBe(state.meals[monday].id);
  expect(after.state?.pantry).toEqual(before.state!.pantry);
  expect(after.state?.shoppingPurchases ?? []).toHaveLength(0);
});

test("swap two dinners atomically and refuse a move into a locked dinner", async ({ page, request }) => {
  const { send, apply, chat, review, state } = await openWeek(page, request);
  const before = await saved(request);
  await send("Swap Monday’s dinner with Tuesday’s dinner");
  await expect(review).toContainText("Tomato Rice");
  await expect(review).toContainText("Salmon Bowl");
  expect(await saved(request)).toEqual(before);
  const swapped = await apply();
  expect(swapped.revision).toBe(before.revision + 1);
  expect(swapped.state!.meals[monday]).toMatchObject({ id: state.meals[tuesday].id, date: monday });
  expect(swapped.state!.meals[tuesday]).toMatchObject({ id: state.meals[monday].id, date: tuesday });
  await send("Move Tuesday’s dinner to Wednesday");
  await expect(chat.getByRole("log")).toContainText("locked");
  await expect(review).toHaveCount(0);
  expect(await saved(request)).toEqual(swapped);
});

test("clarify a rice batch, opt into cooking deductions and undo the completed dinner", async ({ page, request }) => {
  const { send, apply, chat, review } = await openWeek(page, request);
  const before = await saved(request);
  await send("Set pantry rice to 60 g");
  await expect(chat.getByRole("log")).toContainText("Which rice batch");
  await expect(review).toHaveCount(0);
  await chat.getByRole("button", { name: /50 g.*freezer/ }).click();
  await expect(review).toContainText("60 g");
  expect(await saved(request)).toEqual(before);
  const adjusted = await apply();
  expect(adjusted.state!.pantry.map(p => p.measure)).toEqual(["300 g", "60 g"]);
  await send("Mark Monday’s dinner cooked");
  const deduct = review.getByRole("checkbox", { name: "Deduct matching pantry stock" });
  await expect(deduct).not.toBeChecked();
  await expect(review).toContainText("Pantry stock stays the same");
  await deduct.click();
  await expect(deduct).toBeChecked();
  await expect(review).toContainText(/rice: .* → .* in pantry/);
  expect(await saved(request)).toEqual(adjusted);
  const cooked = await apply();
  expect(cooked.state!.meals[monday].status).toBe("cooked");
  expect(cooked.state!.pantry.reduce((sum, stock) => sum + parseFloat(stock.measure), 0)).toBe(160);
  await send("Undo cooked for Monday");
  await expect(review).toContainText("cooked → planned");
  expect(await saved(request)).toEqual(cooked);
  const undone = await apply();
  expect(undone.state!.meals[monday].status).toBe("planned");
  expect(undone.state!.pantry).toEqual(adjusted.state!.pantry);
});
