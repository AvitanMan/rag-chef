import { expect, type Locator, type Page } from "@playwright/test";
import type { ChefApiResponse } from "../../../app/lib/chef-schema";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import { EMPTY_KITCHEN } from "../../../app/lib/kitchen-types";
import { test } from "./cooking-fixture";
import { navigate, readAfterSave, saved } from "./pending-kitchen-outbox";

const today = "2026-10-22", tomorrow = "2026-10-23";
const question = "How long should I simmer the rice?";
const draft = "Should I fluff it now?";
const instructions = ["Rinse the rice.", "Simmer the rice for 10 minutes.", "Let the rice rest for 5 minutes.", "Fluff the rice with a fork."];

async function ask(page: Page, help: Locator, text: string, step: number) {
  await help.getByRole("textbox").fill(text);
  const pending = page.waitForResponse(r => r.url().endsWith("/api/chef") && r.request().method() === "POST");
  await help.getByRole("button", { name: "Ask Chef about step" }).click();
  const response = await pending;
  expect(response.ok()).toBe(true);
  const data: ChefApiResponse = await response.json();
  expect(data).toMatchObject({ answerStatus: "answered", generation: "catalog_fallback",
    verification: { status: "not_required" }, resolvedContext: { purpose: "cooking", stepEvidenceId: "S" + step },
    sourceFacts: [{ evidenceId: "S" + step, fact: instructions[step - 1] }] });
  await expect(help.locator(".step-explanation")).toHaveText(data.answer);
  return data;
}

async function assertFocus(button: Locator) {
  await expect(button).toBeFocused();
  expect(await button.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return height >= 44 && element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
}

test("Earlier advice keeps step 2 separate from step 3, its draft and running timer", async ({ importRecipe, page, request }, info) => {
  const mobile = info.project.name === "mobile";
  const activate = (control: Locator) => mobile ? control.tap() : control.click();
  await page.clock.install({ time: new Date(today + "T12:00:00+03:00") });
  const recipe = await importRecipe("Stovetop Rice", instructions);
  const state = { ...EMPTY_KITCHEN, migratedLegacy: true,
    meals: { [today]: createPlannedMeal(today, recipe), [tomorrow]: createPlannedMeal(tomorrow, recipe) } };
  const { revision } = await saved(request);
  expect((await request.put("/api/kitchen", { data: { state, revision } })).ok()).toBe(true);
  await page.goto("/");
  const before = await readAfterSave(page, request);
  await page.getByRole("button", { name: "Cook dinner", exact: true }).click();
  const cooking = page.getByRole("dialog", { name: "Cooking " + recipe.title, exact: true });
  const next = cooking.getByRole("button", { name: /Next step/ });
  const help = cooking.getByRole("region", { name: "Cooking step help" });
  const earlier = cooking.getByRole("button", { name: /^Earlier advice/ });
  const panel = cooking.getByRole("region", { name: "Earlier advice · Step 2" });
  const calls: string[] = [];
  page.on("request", r => calls.push(r.method() + " " + new URL(r.url()).pathname));
  await next.click();
  await cooking.getByText("Ask about this step", { exact: true }).click();
  const previous = await ask(page, help, question, 2);
  await expect(earlier).toHaveCount(0);
  await next.click();
  await expect(cooking.getByRole("heading", { name: "Earlier advice · Step 2" })).toBeVisible();
  await expect(earlier).toHaveAttribute("aria-expanded", "false");
  await expect(help.locator(".step-chef-reply")).toHaveCount(0);
  await cooking.getByRole("button", { name: "Start 5 min from this step" }).click();
  const current = await ask(page, help, "How long does this step take?", 3);
  await help.getByText("Source for this answer", { exact: true }).click();
  await expect(help.locator("blockquote")).toHaveText(instructions[2]);
  await help.getByRole("textbox").fill(draft);
  const session = () => page.evaluate(() => JSON.parse(localStorage.getItem("rag-chef-cooking-v1")!));
  const active = await session();
  expect(active).toMatchObject({ step: 2, plannedMeal: { id: state.meals[today].id }, timer: { status: "running" } });
  expect(JSON.stringify(active)).not.toContain(question);
  expect(calls.filter(path => path === "POST /api/chef")).toHaveLength(2);
  const requestCount = calls.length;

  await activate(earlier);
  await expect(earlier).toHaveAttribute("aria-expanded", "true");
  await expect(panel).toContainText(question);
  await expect(panel.locator(".step-explanation")).toHaveText(previous.answer);
  await expect(panel.getByRole("heading", { name: "Source for step 2" })).toBeVisible();
  await expect(panel.locator("blockquote")).toHaveText(instructions[1]);
  const citation = panel.getByRole("link", { name: previous.citations[0].sourceName + " (original source)" });
  await expect(citation).toHaveAttribute("href", recipe.sourceUrl);
  await expect(panel).not.toContainText(instructions[2]);
  const timer = cooking.getByRole("timer", { name: "Time remaining", exact: true });
  const seconds = async () => (await timer.innerText()).split(":").reduce((n, part) => n * 60 + Number(part), 0);
  const start = await seconds();
  await page.clock.fastForward(3100);
  await expect.poll(seconds).toBeLessThanOrEqual(start - 3);
  await expect(cooking.getByRole("button", { name: "Pause timer" })).toBeVisible();
  await activate(panel.getByRole("button", { name: "Close earlier advice" }));
  await assertFocus(earlier);
  await expect(panel).toBeHidden();
  await earlier.press("Enter");
  await expect(panel).toBeVisible();
  await cooking.locator(".cook-step-number").evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
  await expect(panel.getByRole("button", { name: "Close earlier advice" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("earlier-advice.png"), scale: "css", animations: "disabled" });
  if (mobile) {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: "dark" });
  }
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await earlier.press("Tab");
  await expect(citation).toBeFocused();
  await citation.press("Escape");
  await assertFocus(earlier);
  await expect(panel).toBeHidden();
  await expect(cooking.locator(".cook-step-number")).toHaveText("Step 3");
  await expect(help.getByRole("textbox")).toHaveValue(draft);
  await expect(help.locator(".step-explanation")).toHaveText(current.answer);
  await expect(help.locator("blockquote")).toBeVisible();
  await expect(help.locator("blockquote")).toHaveText(instructions[2]);
  expect(await session()).toEqual(active);
  expect(calls.slice(requestCount)).toEqual([]);
  expect(await saved(request)).toEqual(before);

  const exit = cooking.getByRole("button", { name: /Exit cooking/ });
  await exit.click();
  await page.getByRole("button", { name: "Resume cooking" }).click();
  await expect(cooking.locator(".cook-step-number")).toHaveText("Step 3");
  await expect(earlier).toHaveCount(0);
  await next.click();
  await expect(earlier).toHaveCount(0);
  await exit.click();
  await navigate(page, "Plan");
  await page.locator("#dinner-" + tomorrow).getByRole("button", { name: /^Cook / }).click();
  await page.getByRole("dialog", { name: "Replace cooking session" }).getByRole("button", { name: "Replace cooking session" }).click();
  await next.click();
  await next.click();
  await expect(cooking.locator(".cook-step-number")).toHaveText("Step 3");
  expect((await session()).plannedMeal.id).toBe(state.meals[tomorrow].id);
  await expect(earlier).toHaveCount(0);
  expect(await saved(request)).toEqual(before);
});
