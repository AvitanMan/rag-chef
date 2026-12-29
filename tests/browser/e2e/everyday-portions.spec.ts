import { expect, test, type APIRequestContext } from "@playwright/test";
import { COOKING_SESSION_KEY, createCookingSession } from "../../../app/lib/cooking-session";
import { DEMO_RECIPES, DEMO_SOURCE } from "../../../app/lib/demo-recipes";
import { createPlannedMeal } from "../../../app/lib/kitchen-state";
import type { Recipe } from "../../../app/lib/recipe-types";
import { saved } from "./pending-kitchen-outbox";

const day = "2026-10-22";
const now = new Date(day + "T12:00:00+03:00");
const original = DEMO_RECIPES.find(recipe => recipe.id === "everyday-tomato-eggs-toast")!;
const installed: Recipe = { ...original, id: `${DEMO_SOURCE.id}:${original.id}`, source: { ...original.source, url: DEMO_SOURCE.url } };
// Previous installed method, as captured in kitchen backups and cooking sessions.
const previous: Recipe = { ...installed, instructions: [
  "Peel and finely chop the onion and garlic. Warm the olive oil in a frying pan with a lid over medium heat. Cook the onion, stirring, until softened. Add the garlic and paprika and stir until fragrant.",
  "Add the tomatoes, salt and black pepper. Simmer uncovered, stirring occasionally, until the sauce thickens enough to hold a shallow well made with a spoon.",
  "Make four shallow wells in the sauce. Crack one egg into a small bowl, then slide it into a well; repeat with the remaining eggs. Reduce the heat to low, cover, and cook gently until both the egg whites and yolks are firm. Keep the sauce at a gentle simmer so it does not scorch.",
  "While the eggs cook, toast the bread in a dry frying pan over medium heat, turning until crisp on both sides.",
  "Divide the eggs and tomato sauce between two plates and serve with the toast.",
] };

async function planDinner(request: APIRequestContext, recipe: Recipe, servings: number) {
  const { revision } = await saved(request);
  const meal = { ...createPlannedMeal(day, recipe), servings };
  const response = await request.put("/api/kitchen", { data: { revision, state: {
    schemaVersion: 2, pantry: [{ name: "eggs", measure: "10", id: "eggs" }],
    meals: { [day]: meal }, shoppingChecked: {}, migratedLegacy: true,
  } } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return meal;
}

for (const [version, recipe, servings] of [["new", installed, 2], ["previous", previous, 4]] as const) {
  test(`${version} installed skillet directions agree with a dinner for ${servings}`, async ({ page, request }) => {
    await page.clock.setFixedTime(now);
    await planDinner(request, recipe, servings);
    await page.route("**/api/recipes/catalog", route => route.fulfill({ json: { recipes: [recipe] } }));
    await page.goto("/");
    await page.getByRole("button", { name: "Recipe details", exact: true }).press("Enter");
    const drawer = page.getByRole("dialog", { name: recipe.title, exact: true });
    const planned = drawer.getByRole("region", { name: "Planned dinner ingredients" });
    await expect(planned.locator("li").first()).toContainText(`eggs${2 * servings}`);
    await expect(drawer.locator(".instruction-list")).toContainText(/one shallow well (?:per|for each) egg/i);
    await expect(drawer.locator(".instruction-list")).not.toContainText(/four shallow wells|two plates/i);
    await drawer.getByRole("button", { name: "Start cooking", exact: true }).click();
    const cooking = page.getByRole("dialog", { name: `Cooking ${recipe.title}` });
    await cooking.getByRole("button", { name: /Next step/ }).click();
    await cooking.getByRole("button", { name: /Next step/ }).click();
    await expect(cooking).toContainText(/one shallow well (?:per|for each) egg/i);
    await cooking.locator(".cook-ingredients summary").click();
    await expect(cooking.getByRole("region", { name: "Ingredients for this dinner" }).locator("li").first()).toContainText(`eggs${2 * servings}`);
    expect((await saved(request)).state!.meals[day].recipe).toEqual(recipe);
  });
}

test("resuming a legacy skillet preserves step, timer, focus and the dinner used for completion and Undo", async ({ page, request }) => {
  await page.clock.setFixedTime(now);
  const meal = await planDinner(request, previous, 4);
  const session = createCookingSession(previous, previous.instructions, "Main method", meal);
  session.step = 2;
  session.timer = { status: "running", durationMs: 300_000, remainingMs: 300_000, endAt: now.getTime() + 300_000 };
  await page.addInitScript(({ key, session }) => localStorage.setItem(key, JSON.stringify(session)), { key: COOKING_SESSION_KEY, session });
  await page.goto("/");
  const resume = page.getByRole("button", { name: "Resume cooking", exact: true });
  await resume.press("Enter");
  const cooking = page.getByRole("dialog", { name: `Cooking ${previous.title}` });
  await expect(cooking).toContainText("Step 3");
  await expect(cooking).toContainText(/one shallow well (?:per|for each) egg/i);
  await expect(cooking.getByRole("timer", { name: "Time remaining" })).toHaveText("05:00");
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), COOKING_SESSION_KEY)).toEqual(session);
  await page.keyboard.press("Escape");
  await expect(resume).toBeFocused();
  await resume.press("Enter");
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await cooking.getByRole("button", { name: /Next step/ }).click();
  await expect(cooking).not.toContainText(/two plates/i);
  await cooking.getByRole("button", { name: "Finish cooking", exact: true }).click();
  const review = cooking.getByRole("region", { name: "Complete dinner", exact: true });
  await review.getByRole("checkbox").check();
  await review.getByRole("button", { name: "Mark dinner cooked", exact: true }).click();
  await expect.poll(async () => (await saved(request)).state!.pantry[0].measure).toBe("2");
  await page.getByRole("button", { name: "Undo cooked" }).click();
  await expect.poll(async () => (await saved(request)).state!.pantry[0].measure).toBe("10");
  expect((await saved(request)).state!.meals[day].recipe).toEqual(previous);
});
