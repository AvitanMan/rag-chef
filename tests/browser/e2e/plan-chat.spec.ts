import { planChatAlert } from "./app-alerts";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { PlanChatTurnResponse } from "../../../app/lib/plan-chat-contract";
import type { Thread } from "../../../app/lib/plan-chat-thread";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { Recipe } from "../../../app/lib/recipe-types";
import { navigate, saved } from "./pending-kitchen-outbox";

const week = "2026-10-19";
async function setup(page: Page, request: APIRequestContext, savedInstructions?: string[]) {
  await page.clock.install({ time: new Date(week + "T12:00:00+03:00") });
  const catalog = await (await request.get("/api/recipes/catalog")).json() as { recipes: Recipe[] };
  const salmon = createPlannedMeal(week, catalog.recipes.find(recipe => recipe.id === "fixture-fish-bowl")!);
  const tomato = createPlannedMeal("2026-10-20", catalog.recipes.find(recipe => recipe.id === "fixture-tomato-rice")!);
  if (savedInstructions) tomato.recipe!.instructions = savedInstructions;
  const start = await saved(request);
  const seed = await request.put("/api/kitchen", { data: { revision: start.revision, state: {
    schemaVersion: 2, migratedLegacy: true, meals: { [week]: salmon, [tomato.date]: tomato }, shoppingChecked: {},
    pantry: [{ id: "rice", name: "rice", measure: "300 g" }, { id: "salmon", name: "salmon", measure: "200 g" }, { id: "tomato", name: "tomato", measure: "2" }],
  } } });
  expect(seed.ok(), await seed.text()).toBeTruthy();
  await page.goto("/");
  await navigate(page, "Plan");
  await openChat(page);
}
async function openChat(page: Page) {
  const trigger = page.getByRole("button", { name: "Chat with Chef", exact: true });
  if ((page.viewportSize()?.width ?? 1280) <= 1050) await trigger.click();
  await expect(page.getByRole("textbox", { name: "Message Chef" })).toBeVisible();
}
async function closeChat(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) <= 1050) await page.getByRole("button", { name: "Close Plan chat", exact: true }).click();
}
async function send(page: Page, message: string, expectedDraft = "") {
  await page.getByRole("textbox", { name: "Message Chef" }).fill(message);
  const pending = page.waitForResponse(response => response.url().endsWith("/api/kitchen/plan-chat/turn"));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await pending;
  expect(response.ok(), await response.text()).toBeTruthy();
  await expect(page.getByRole("textbox", { name: "Message Chef" })).toHaveValue(expectedDraft);
  return await response.json() as PlanChatTurnResponse;
}
const control = () => process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";

test("Plan chat directs changed versions to the saved recipe and still lets me plan another day", async ({ page, request }) => {
  await setup(page, request, ["Toast the rice before simmering."]);
  const before = await saved(request);
  const reply = await send(page, "Plan Tomato Rice for Tuesday");
  expect(reply.kind).toBe("clarification");
  const log = page.getByRole("log", { name: "Conversation with Chef" });
  await expect(log).toContainText("The recipe saved for Tue, Oct 20 has different cooking details");
  await expect(log).toContainText("View saved dinner and Compare with catalog");
  const review = page.getByRole("region", { name: "Proposed changes" });
  await expect(review).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Apply changes" })).toHaveCount(0);
  await send(page, "Plan Tomato Rice for Thursday");
  await expect(review).toContainText("2026-10-22: empty → Tomato Rice");
  await expect(review.getByRole("button", { name: "Apply changes" })).toBeEnabled();
  expect(await saved(request)).toEqual(before);
});

const included = "To buy after Apply: rice 25 g.";
const excluded = "To buy without applying the purchase: rice 100 g.";
const comparisons: [string, string[]][] = [
  ["What would I still need to buy if I apply this purchase?", [included]],
  ["What would I still need to buy if I skip this purchase?", [excluded]],
  ["What would I still need to buy with and without applying this purchase?", [included, excluded]],
];

const offlinePurchases: [string, string[]][] = [
  ...comparisons,
  ["The shop charged me for the rice but left it out of the bag. How much rice do I still need to pick up?", [excluded]],
  ["The rice will arrive the day after both dinners. What amount of rice do I need to buy in time to cook them?", [excluded]],
  ["Once I accept the rice receipt, how many grams will I still need for the two dinners?", [included]],
  ["I can still accept that rice purchase or turn it down. While I’m deciding, what rice shortage should I plan for?", [included, excluded]],
  ["Make it 50 g", []],
];

async function storedProposal(page: Page) {
  const thread: Thread = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), "rag-chef:plan-chat:v1:" + week);
  return thread.proposal!;
}

for (const [message, totals] of offlinePurchases) {
  test("offline purchase review: " + message, async ({ page, request }) => {
    await setup(page, request);
    const before = await saved(request);
    const review = page.getByRole("region", { name: "Proposed changes" });
    const apply = review.getByRole("button", { name: "Apply changes" });
    const rows = review.getByRole("listitem");
    let applies = 0;
    page.on("request", req => { if (req.url().endsWith("/api/kitchen/plan-chat/apply")) applies++; });
    try {
      expect((await request.post(control(), { data: { unavailable: true, resetCalls: true } })).ok()).toBeTruthy();
      await send(page, "I bought 75 g of rice");
      await expect(review).toContainText("purchase of 75 g rice");
      await expect(apply).toBeEnabled();
      const original = await storedProposal(page);
      expect(original.review.expectedRevision).toBe(before.revision);
      const originalRows = await rows.allTextContents();

      const reply = await send(page, message);
      const current = await storedProposal(page);
      expect(applies).toBe(0);
      expect(await saved(request)).toEqual(before);
      if (totals.length) {
        await expect(rows).toHaveText(originalRows);
        expect(current).toEqual(original);
        const answer = page.getByRole("log").locator(".plan-message.assistant p").last();
        await expect(answer).toHaveText(reply.message);
        expect.soft(reply.kind, reply.message).toBe("answer");
        expect.soft(reply.awaitingCorrection).toBeUndefined();
        expect.soft([included, excluded].filter(total => reply.message.includes(total))).toEqual(totals);
      } else {
        expect(reply.kind).toBe("proposal");
        await expect(review).toContainText("purchase of 50 g rice");
        expect(current.review.digest).not.toBe(original.review.digest);
        expect(current.commandId).not.toBe(original.commandId);
      }
      await expect.soft(apply).toBeEnabled();
      expect((await (await request.get(control())).json()).calls).toHaveLength(0);
    } finally {
      await request.post(control(), { data: { unavailable: false } });
    }
  });
}

test("rice shopping comparisons and quantity questions keep the purchase in review until Apply", async ({ page, request }) => {
  await setup(page, request);
  const before = await saved(request);
  const review = page.getByRole("region", { name: "Proposed changes" });
  const apply = review.getByRole("button", { name: "Apply changes" });
  const answer = page.getByRole("log").locator(".plan-message.assistant p").last();
  await send(page, "I bought 75 g of rice");
  const rows = review.getByRole("listitem");
  await expect(review).toContainText("purchase of 75 g rice");
  const originalReview = await rows.allTextContents();

  for (const [question, expected] of comparisons) {
    await send(page, question);
    for (const result of [included, excluded]) {
      if (expected.includes(result)) await expect(answer).toContainText(result);
      else await expect(answer).not.toContainText(result);
    }
    await expect(rows).toHaveText(originalReview);
    await expect(apply).toBeEnabled();
    expect(await saved(request)).toEqual(before);
  }

  await send(page, "Make it 200 g");
  await expect(review).toContainText("purchase of 200 g rice");
  const largerReview = await rows.allTextContents();
  await send(page, "How much would a quarter be?");
  await expect(answer).toContainText(/\b50 g\b/);
  await expect(rows).toHaveText(largerReview);
  await expect(apply).toBeEnabled();
  expect(await saved(request)).toEqual(before);

  await send(page, "Make it a quarter of that");
  await expect(review).toContainText("purchase of 50 g rice");
  await expect(apply).toBeEnabled();
  expect(await saved(request)).toEqual(before);
  await apply.click();
  await expect(review).toHaveCount(0);
  const after = await saved(request);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.state?.shoppingPurchases).toMatchObject([{ items: [{ pantry: { name: "rice", measure: "50 g" } }] }]);
  expect(after.state?.pantry.filter(item => item.name === "rice").map(item => item.measure)).toEqual(["300 g", "50 g"]);
});

test("Plan keeps a reviewed thread visible and can reconnect after Kitchen fails to load", async ({ page, request }) => {
  await setup(page, request);
  await send(page, "I bought 75 g of rice");
  const before = await saved(request);
  const apply = page.getByRole("button", { name: "Apply changes" });
  await expect(apply).toBeEnabled();
  await page.route("**/api/kitchen", route => route.fulfill({ status: 503, body: "Unavailable" }));
  await page.reload();
  await navigate(page, "Plan");
  await openChat(page);
  const retry = page.getByRole("button", { name: "Retry kitchen connection" });
  await expect(retry).toBeVisible();
  await expect(apply).toBeDisabled();
  await page.unroute("**/api/kitchen");
  await retry.click();
  await expect(apply).toBeEnabled();
  expect(await saved(request)).toEqual(before);
});

async function blockNextPendingSave(page: Page) {
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key.includes("rag-chef:plan-chat:v1:") && JSON.parse(value).pending) {
        Storage.prototype.setItem = original;
        throw new DOMException("Storage full", "QuotaExceededError");
      }
      original.call(this, key, value);
    };
  });
}

test("a browser storage failure keeps the proposed purchase editable and sends no Apply request", async ({ page, request }) => {
  await setup(page, request);
  const initial = await saved(request);
  await send(page, "I bought 100 g of rice");
  const proposal = page.getByRole("region", { name: "Proposed changes" });
  const apply = proposal.getByRole("button", { name: "Apply changes" });
  const applyIds: string[] = [];
  page.on("request", req => {
    if (req.url().endsWith("/api/kitchen/plan-chat/apply")) applyIds.push(req.postDataJSON().commandId);
  });
  await blockNextPendingSave(page);
  await page.evaluate(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (this === localStorage && key.includes("rag-chef:plan-chat:v1:")) {
        Storage.prototype.getItem = original;
        throw new DOMException("Storage blocked", "SecurityError");
      }
      return original.call(this, key);
    };
  });
  await apply.click();
  await expect(planChatAlert(page)).toContainText("Apply changes again");
  expect(applyIds).toHaveLength(0);
  expect(await saved(request)).toEqual(initial);
  await expect(apply).toBeEnabled();
  await expect(proposal).toContainText("100 g");
  await send(page, "Make it 75 g instead");
  await expect(proposal).toContainText("75 g");
  await apply.click();
  await expect(page.getByRole("log")).toContainText("Applied to your kitchen");
  expect(applyIds).toHaveLength(1);
  const after = await saved(request);
  expect(after.revision).toBe(initial.revision + 1);
  expect(after.state?.pantry.filter(item => item.name === "rice").map(item => item.measure)).toEqual(["300 g", "75 g"]);
});

test("offline rice conversation survives a week change and a lost purchase acknowledgement", async ({ page, request }) => {
  await setup(page, request);
  await request.post(control(), { data: { unavailable: true, resetCalls: true } });
  try {
    const initial = await saved(request);
    const log = page.getByRole("log");
    await send(page, "Why do I need more rice?");
    for (const fact of ["100 g", "300 g", "400 g", "Tomato Rice", "Salmon Bowl"]) await expect(log).toContainText(fact);
    await send(page, "I bought 100 g of rice");
    await send(page, "Make it 75 g instead");
    const proposal = page.getByRole("region", { name: "Proposed changes" });
    await expect(proposal).toContainText("75 g");
    await expect(proposal).toContainText("25 g");
    const reviewedChanges = await proposal.getByRole("listitem").allTextContents();
    const lastAnswer = log.locator(".plan-message.assistant").last();
    await send(page, "What if I apply this purchase and make Tuesday's dinner for three, what would I need to buy?");
    await expect(lastAnswer).toContainText("rice: 100 g → 125 g");
    await send(page, "What if I make Tuesday's dinner for three, what would I need to buy?");
    await expect(lastAnswer).toContainText("rice: 100 g → 200 g");
    await expect(proposal.getByRole("listitem")).toHaveText(reviewedChanges);
    await send(page, "What do I need to buy this week?");
    await expect(proposal).toContainText("75 g");
    expect(await saved(request)).toEqual(initial);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath("rice-purchase-review.png") });

    await closeChat(page);
    await page.getByRole("button", { name: "Next week" }).click();
    await openChat(page);
    await expect(page.getByRole("log")).toBeEmpty();
    await expect(proposal).toHaveCount(0);
    await closeChat(page);
    await page.getByRole("button", { name: "Previous week" }).click();
    await openChat(page);
    await expect(proposal.getByRole("button", { name: "Apply changes" })).toBeEnabled();
    await expect(proposal).toContainText("25 g");

    const ids: string[] = [];
    await page.route("**/api/kitchen/plan-chat/apply", async route => {
      ids.push(route.request().postDataJSON().commandId);
      if (ids.length > 1) return route.continue();
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBeTruthy();
      await route.abort("failed");
    });
    await proposal.getByRole("button", { name: "Apply changes" }).click();
    await expect(planChatAlert(page).filter({ hasText: "unconfirmed" })).toBeVisible();
    await page.reload();
    await navigate(page, "Plan");
    await openChat(page);
    await blockNextPendingSave(page);
    await page.getByRole("button", { name: "Check save" }).click();
    await expect(log).toContainText("Applied to your kitchen");
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    const after = await saved(request);
    expect(after.revision).toBe(initial.revision + 1);
    expect(after.state?.shoppingPurchases).toHaveLength(1);
    expect(after.state?.pantry.filter(item => item.name === "rice").map(item => item.measure)).toEqual(["300 g", "75 g"]);
    expect(after.state?.meals).toEqual(initial.state?.meals);
    await closeChat(page);
    await navigate(page, "Shopping");
    // Navigation chooses the same week as the visible plan.
    await expect(page.getByRole("checkbox", { name: "Bought rice 25 g", exact: true })).toBeVisible();
    const model = await (await request.get(control())).json();
    expect(model.calls).toHaveLength(0);
  } finally { await request.post(control(), { data: { unavailable: false } }); }
});

test("a replacement dinner invalidates the displayed move and leaves both slots intact", async ({ page, request }) => {
  await setup(page, request);
  await send(page, "Move Monday's dinner to Thursday");
  const proposal = page.getByRole("region", { name: "Proposed changes" });
  await expect(proposal).toContainText("Salmon Bowl");
  const snapshot = await saved(request);
  const state = snapshot.state!;
  const replacement = createPlannedMeal(week, state.meals["2026-10-20"].recipe!);
  state.meals[week] = replacement;
  expect((await request.put("/api/kitchen", { data: { revision: snapshot.revision, state } })).ok()).toBeTruthy();
  await proposal.getByRole("button", { name: "Apply changes" }).click();
  await expect(page.getByRole("log")).toContainText(/proposal changed/i);
  await expect(proposal).toHaveCount(0);
  const after = await saved(request);
  expect(after.state?.meals[week]?.id).toBe(replacement.id);
  expect(after.state?.meals["2026-10-22"]).toBeUndefined();
});

test("an interrupted correction returns with its week and requires a fresh reply before Apply", async ({ page, request }) => {
  await setup(page, request);
  const initial = await saved(request);
  await send(page, "I bought 100 g of rice");
  const text = "Make it 75 g instead";
  const question = "Why do I need more rice?";
  const editor = page.getByRole("textbox", { name: "Message Chef" });
  const review = page.getByRole("region", { name: "Proposed changes" });
  const apply = review.getByRole("button", { name: "Apply changes" });
  let attempts = 0;
  let questions = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/kitchen/plan-chat/turn", async route => {
    const message = route.request().postDataJSON().message;
    if (message === question && ++questions === 1) return route.abort("failed");
    if (message !== text || ++attempts > 1) return route.continue();
    await held;
    await route.abort().catch(() => {});
  });
  try {
    await editor.fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(() => attempts).toBe(1);
    await closeChat(page);
    await page.getByRole("button", { name: "Next week" }).click();
    await openChat(page);
    await expect(editor).toHaveValue("");
    await expect(page.getByRole("log")).toBeEmpty();
    await closeChat(page);
    await page.getByRole("button", { name: "Previous week" }).click();
    await openChat(page);
    release();
    await expect(editor).toHaveValue(text);
    await expect(review).toContainText("100 g");
    await expect(apply).toBeDisabled();
    await editor.fill(question);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(planChatAlert(page)).toBeVisible();
    await page.reload();
    await navigate(page, "Plan");
    await openChat(page);
    await expect(editor).toHaveValue(question);
    await expect(apply).toBeDisabled();
    expect(attempts).toBe(1);
    expect(questions).toBe(1);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("log")).toContainText("400 g");
    await expect(editor).toHaveValue(text);
    await expect(apply).toBeDisabled();
    expect(questions).toBe(2);

    const interrupted = await storedProposal(page);
    const side = await send(page, "The rice was missing from my bag. How much should we buy?", text);
    expect(side.message).toBe(excluded);
    expect(await storedProposal(page)).toEqual(interrupted);
    await expect(apply).toBeDisabled();
    expect(await saved(request)).toEqual(initial);

    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(review).toContainText("25 g");
    await expect(apply).toBeEnabled();
    await expect(page.getByRole("log").getByText(text, { exact: true })).toHaveCount(1);
    expect(attempts).toBe(2);
    expect(await saved(request)).toEqual(initial);
    await apply.click();
    await expect(page.getByRole("log")).toContainText("Applied to your kitchen");
    const after = await saved(request);
    expect(after.state?.shoppingPurchases).toHaveLength(1);
    expect(after.state?.pantry.filter(item => item.name === "rice").map(item => item.measure)).toEqual(["300 g", "75 g"]);
  } finally { release(); }
});

test("adding a dinner move cannot release an interrupted rice correction", async ({ page, request }) => {
  await setup(page, request);
  const initial = await saved(request);
  const editor = page.getByRole("textbox", { name: "Message Chef" });
  const submit = page.getByRole("button", { name: "Send", exact: true });
  const review = page.getByRole("region", { name: "Proposed changes" });
  const apply = review.getByRole("button", { name: "Apply changes" });
  await send(page, "I bought 100 g of rice");
  const changes = review.getByRole("list").first().getByRole("listitem");
  const purchaseOnly = await changes.allTextContents();
  expect(purchaseOnly).toHaveLength(1);
  const correction = "Make it 75 g instead";
  await page.route("**/api/kitchen/plan-chat/turn", route => route.abort("failed"), { times: 1 });
  await editor.fill(correction);
  await submit.click();
  await expect(planChatAlert(page)).toBeVisible();
  await expect(apply).toBeDisabled();

  const move = "Also move Monday’s dinner to Thursday";
  await editor.fill(move);
  const reply = page.waitForResponse(response => response.url().endsWith("/api/kitchen/plan-chat/turn"));
  await submit.click();
  expect((await reply).ok()).toBeTruthy();
  await expect(page.getByText("Chef is checking your week…")).toHaveCount(0);
  await expect(changes).toHaveText(purchaseOnly);
  const log = page.getByRole("log");
  await expect(log.locator(".plan-message.assistant").last()).toContainText(/(?:send|ask|try).*(?:again|after)/i);
  expect(await saved(request)).toEqual(initial);
  await expect(apply).toBeDisabled();
  await expect(editor).toHaveValue(correction);

  await send(page, correction);
  await send(page, move);
  await expect(changes).toHaveCount(2);
  await expect(changes.filter({ hasText: /purchase of 75 g rice/ })).toBeVisible();
  await expect(changes.filter({ hasText: "Salmon Bowl: " + week + " → 2026-10-22" })).toBeVisible();
  await expect(review).toContainText("rice: 100 g → 25 g");
  expect(await saved(request)).toEqual(initial);
  await apply.click();
  await expect(log).toContainText("Applied to your kitchen");
  const after = await saved(request);
  expect(after.revision).toBe(initial.revision + 1);
  expect(after.state?.shoppingPurchases).toMatchObject([{ items: [{ pantry: { name: "rice", measure: "75 g" } }] }]);
  expect(after.state?.pantry.filter(batch => batch.name === "rice").map(batch => batch.measure)).toEqual(["300 g", "75 g"]);
  expect(after.state?.meals[week]).toBeUndefined();
  expect(after.state?.meals["2026-10-22"]?.id).toBe(initial.state!.meals[week].id);
});

test("a provider outage keeps the draft and a new stock count recomputes the purchase preview", async ({ page, request }) => {
  await setup(page, request);
  await request.post(control(), { data: { unavailable: true, resetCalls: true } });
  try {
    await send(page, "I bought 75 g of rice");
    const proposal = page.getByRole("region", { name: "Proposed changes" });
    await expect(proposal).toContainText("25 g");
    await send(page, "Please rearrange the menu around our busy evenings");
    await expect(page.getByRole("button", { name: "Open pantry", exact: true })).toBeVisible();
    await expect(proposal).toContainText("75 g");
    await expect(proposal.getByRole("button", { name: "Apply changes" })).toBeDisabled();
    await proposal.getByRole("button", { name: "Keep previous proposal" }).click();
    await expect(proposal.getByRole("button", { name: "Apply changes" })).toBeEnabled();

    const before = await saved(request);
    before.state!.pantry.find(item => item.id === "rice")!.measure = "280 g";
    expect((await request.put("/api/kitchen", { data: { revision: before.revision, state: before.state } })).ok()).toBeTruthy();
    await proposal.getByRole("button", { name: "Apply changes" }).click();
    await expect(proposal).toContainText("120 g → 45 g");
    expect((await saved(request)).state?.shoppingPurchases ?? []).toHaveLength(0);
    await proposal.getByRole("button", { name: "Apply changes" }).click();
    await expect(page.getByRole("log")).toContainText("Applied to your kitchen");
    expect((await saved(request)).state?.shoppingPurchases).toHaveLength(1);
  } finally { await request.post(control(), { data: { unavailable: false } }); }
});

test("a newer proposal from a second tab replaces a pending reply for the same week", async ({ page, request, context }) => {
  await setup(page, request);
  const second = await context.newPage();
  await second.clock.install({ time: new Date(week + "T12:00:00+03:00") });
  await second.goto("/");
  await navigate(second, "Plan");
  await openChat(second);
  const initial = await saved(request);
  await send(page, "I bought 90 g of rice");
  const secondReview = second.getByRole("region", { name: "Proposed changes" });
  await expect(secondReview.getByRole("button", { name: "Apply changes" })).toBeEnabled();
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/kitchen/plan-chat/turn", async route => {
    await hold;
    await route.continue().catch(() => {});
  });
  try {
    const started = page.waitForRequest(r => r.url().endsWith("/plan-chat/turn"));
    await page.getByRole("textbox", { name: "Message Chef" }).fill("I bought 100 g of rice");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await started;
    await expect(secondReview.getByRole("button", { name: "Apply changes" })).toBeDisabled();
    await send(second, "I bought 75 g of rice");
    const preview = page.getByRole("region", { name: "Proposed changes" });
    await expect(preview).toContainText("75 g");
    release();
    await expect(preview.getByRole("button", { name: "Apply changes" })).toBeEnabled();
    expect(await saved(request)).toEqual(initial);
    await preview.getByRole("button", { name: "Apply changes" }).click();
    await expect(second.getByRole("log")).toContainText("Applied to your kitchen");
    expect((await saved(request)).state?.shoppingPurchases).toHaveLength(1);
  } finally {
    release();
    await second.close();
  }
});
