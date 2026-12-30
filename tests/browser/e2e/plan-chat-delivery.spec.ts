import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { PlanChatApplyRequest, PlanChatTurnResponse } from "../../../app/lib/plan-chat-contract";
import type { Thread } from "../../../app/lib/plan-chat-thread";
import type { Recipe } from "../../../app/lib/recipe-types";
import { navigate, saved } from "./pending-kitchen-outbox";

const week = "2026-10-19";
const control = process.env.RAG_CHEF_TEST_MODEL_URL + "/__test/control";
const applyPath = "/api/kitchen/plan-chat/apply";
const question = "What if only 30 g is delivered?";

test.beforeEach(async ({ request }) => {
  expect((await request.post(control, { data: { unavailable: true, resetCalls: true } })).ok()).toBeTruthy();
});

test.afterEach(async ({ request }) => {
  const model = await (await request.get(control)).json();
  await request.post(control, { data: { unavailable: false } });
  expect(model.calls).toHaveLength(0);
});

async function openChat(page: Page) {
  await navigate(page, "Plan");
  if (await page.getByRole("button", { name: "Chat with Chef" }).isVisible())
    await page.getByRole("button", { name: "Chat with Chef" }).click();
  await expect(page.getByRole("textbox", { name: "Message Chef" })).toBeVisible();
}

async function send(page: Page, message: string) {
  const input = page.getByRole("textbox", { name: "Message Chef" });
  await input.fill(message);
  const reply = page.waitForResponse(r => r.url().endsWith("/api/kitchen/plan-chat/turn"));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const response = await reply;
  expect(response.ok(), await response.text()).toBeTruthy();
  const result = await response.json() as PlanChatTurnResponse;
  await expect(input).toHaveValue("");
  await expect(page.getByRole("log").locator(".assistant p").last()).toHaveText(result.message);
  return result;
}

async function proposal(page: Page) {
  const thread: Thread = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), "rag-chef:plan-chat:v1:" + week);
  return thread.proposal!;
}

async function reviewRice(page: Page, request: APIRequestContext, needSalmon = false) {
  await page.clock.install({ time: new Date(week + "T12:00:00+03:00") });
  const { recipes } = await (await request.get("/api/recipes/catalog")).json() as { recipes: Recipe[] };
  const monday = createPlannedMeal(week, recipes.find(r => r.id === "fixture-fish-bowl")!);
  const tuesday = createPlannedMeal("2026-10-20", recipes.find(r => r.id === "fixture-tomato-rice")!);
  const pantry = [{ id: "rice", name: "rice", measure: "300 g" }, { id: "tomato", name: "tomato", measure: "2" }];
  if (!needSalmon) pantry.push({ id: "salmon", name: "salmon", measure: "200 g" });
  const seed = await request.put("/api/kitchen", { data: { revision: (await saved(request)).revision, state: {
    schemaVersion: 2, migratedLegacy: true, shoppingChecked: {}, meals: { [week]: monday, [tuesday.date]: tuesday }, pantry,
  } } });
  expect(seed.ok(), await seed.text()).toBeTruthy();
  const before = await saved(request);
  await page.goto("/");
  await openChat(page);
  const review = page.getByRole("region", { name: "Proposed changes" });
  const apply = review.getByRole("button", { name: "Apply changes" });
  const attempts: PlanChatApplyRequest[] = [];
  page.on("request", req => { if (req.url().endsWith(applyPath)) attempts.push(req.postDataJSON()); });
  await send(page, "I bought 75 g of rice");
  await expect(review).toContainText("purchase of 75 g rice");
  await expect(review).toContainText("rice: 100 g → 25 g");
  await expect(apply).toBeEnabled();
  return { before, review, apply, attempts };
}

test("partial delivery stays hypothetical and preserves the proposed purchase", async ({ page, request, isMobile }, info) => {
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 });
  const { before, review, apply, attempts } = await reviewRice(page, request);
  const original = await proposal(page);
  const reply = await send(page, question);
  expect(reply.kind, reply.message).toBe("answer");
  expect(reply.message).toMatch(/no delivery, you still need 100 g of rice/i);
  expect(reply.message).toMatch(/If 30 g arrives, you still need 70 g of rice/i);
  expect(reply.message).toMatch(/If the full 75 g arrives, you still need 25 g of rice/i);
  expect(await proposal(page)).toEqual(original);
  await expect(review).toContainText("purchase of 75 g rice");
  await expect(apply).toBeEnabled();
  expect(await saved(request)).toEqual(before);
  await page.screenshot({ path: info.outputPath("hypothetical-delivery.png"), scale: "css" });
  expect(attempts).toHaveLength(0);
});

test("a vague delivery with two purchases asks which ingredient and keeps Apply available", async ({ page, request }) => {
  const { before, review, apply, attempts } = await reviewRice(page, request, true);
  await send(page, "And I bought 50 g of salmon");
  await expect(review).toContainText("purchase of 75 g rice");
  await expect(review).toContainText("purchase of 50 g salmon");
  const both = await proposal(page);
  const reply = await send(page, question);
  expect(reply.kind, reply.message).toBe("clarification");
  expect(reply.message).toMatch(/which ingredient/i);
  expect(await proposal(page)).toEqual(both);
  await expect(apply).toBeEnabled();
  expect(attempts).toHaveLength(0);
  expect(await saved(request)).toEqual(before);
});
