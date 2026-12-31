import { plannedDinnerFingerprint } from "./cooking-session";
import { buildFillEmptyDaysPreview } from "./fill-empty-days-review";
import { applyKitchenCommand, type KitchenCommandInput } from "./kitchen-commands";
import { addDateDays, createPlannedMeal, weekStart } from "./kitchen-state";
import { DEFAULT_COOKING_PROFILE, DINNER_AMOUNT_LIMITS, type KitchenState, type PlannedMeal } from "./kitchen-types";
import { measureInputProblem, validateKitchenState } from "./kitchen-validation";
import { planChatActionId } from "./plan-chat-contract";
import { canonicalIngredient, shoppingListDelta, undoMealProblem } from "./quantities";
import { recipePlacementProblem } from "./recipe-comparison";
import { evaluateRecipeConstraints, normalizeConstraints } from "./recipe-constraints";
import type { Recipe, RecipeMetadataMap } from "./recipe-types";
import { automaticPurchaseCheckId, mealsForShoppingWeek, placeDinnersInWeek, purchaseDraftProblems, shoppingForWeek } from "./shopping-purchases";

export type PlanChatAction =
  | { kind: "move" | "swap"; from: string; to: string }
  | { kind: "resize"; date: string; portions: number; unit?: "batches" }
  | { kind: "remove" | "undo_cooked"; date: string }
  | { kind: "place"; date: string; recipeId: string; portions?: number }
  | { kind: "fill" }
  | { kind: "pantry_add"; name: string; measure: string }
  | { kind: "pantry_set"; name: string; measure: string; batchId?: string }
  | { kind: "check"; name: string; bought: boolean; itemKey?: string }
  | { kind: "purchase"; name: string; measure: string; itemKey?: string }
  | { kind: "complete"; date: string; deductStock?: boolean };

interface ActionChoice { label: string; actions: PlanChatAction[] }

export class PlanChatActionError extends Error {
  constructor(message: string, public readonly choices: ActionChoice[] = []) {
    super(message);
    this.name = "PlanChatActionError";
  }
}

function fail(message: string): never { throw new PlanChatActionError(message); }

const actionFields: Record<PlanChatAction["kind"], string[]> = {
  move: ["from", "to"], swap: ["from", "to"], resize: ["date", "portions", "unit"],
  remove: ["date"], place: ["date", "recipeId", "portions"], fill: [],
  pantry_add: ["name", "measure"], pantry_set: ["name", "measure", "batchId"],
  check: ["name", "bought", "itemKey"], purchase: ["name", "measure", "itemKey"],
  complete: ["date", "deductStock"], undo_cooked: ["date"],
};

export function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const time = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === value;
}

function textField(value: unknown, max: number): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
}

function validPortions(value: unknown, batches: boolean): value is number {
  const { min, max, step } = batches ? DINNER_AMOUNT_LIMITS.batches : DINNER_AMOUNT_LIMITS.servings;
  return typeof value === "number" && Number.isInteger(value / step) && value >= min && value <= max;
}

export function parsePlanChatActions(value: unknown): PlanChatAction[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) fail("Review between one and twenty changes at a time.");
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) fail("Choose a supported kitchen change.");
    const entry = item as Record<string, unknown>;
    if (typeof entry.kind !== "string" || !Object.hasOwn(actionFields, entry.kind)) fail("Choose a supported kitchen change.");
    const kind = entry.kind as PlanChatAction["kind"];
    const fields = actionFields[kind];
    if (Object.keys(entry).some(key => key !== "kind" && !fields.includes(key))) fail("This kitchen change contains an unexpected field.");
    for (const key of fields) {
      const field = entry[key];
      switch (key) {
        case "date": case "from": case "to":
          if (!calendarDate(field)) fail("Choose a calendar date for the dinner.");
          break;
        case "unit":
          if (field !== undefined && field !== "batches") fail("Use servings or recipe batches.");
          break;
        case "portions":
          if (!(kind === "place" && field === undefined) && !validPortions(field, entry.unit === "batches")) fail("Choose a valid number of servings or batches.");
          break;
        case "deductStock":
          if (field === undefined) break;
          // Fall through to the same boolean validation as a Bought request.
        case "bought":
          if (typeof field !== "boolean") fail("Choose whether to include this change.");
          break;
        case "measure": {
          if (typeof field !== "string" || (kind === "purchase" && !field.trim())) fail("Enter the amount you actually bought or used.");
          const problem = measureInputProblem(field);
          if (problem) fail(problem);
          break;
        }
        case "itemKey": case "batchId":
          if (field === undefined) break;
          if (!textField(field, key === "itemKey" ? 500 : 200)) fail("Select a current kitchen item.");
          break;
        default:
          if (!textField(field, 200)) fail("Name the recipe or ingredient to change.");
      }
    }
    return { ...entry } as PlanChatAction;
  });
}

export interface PlanChatPreviewInput {
  state: KitchenState;
  week: string;
  today: string;
  seed: string;
  occurredAt: string;
  recipes: Recipe[];
  metadataByRecipeId: RecipeMetadataMap;
  contentHashesByRecipeId: Record<string, string>;
  actions: PlanChatAction[];
}

export function quantityLabel(meal: PlannedMeal) {
  return meal.baseServings ? `${meal.servings} servings` : `${meal.batches} recipe batches`;
}

function batchLabel(batch: KitchenState["pantry"][number]) {
  return [batch.name, batch.measure || "amount unknown", batch.location, batch.useBy && `use by ${batch.useBy}`].filter(Boolean).join(" · ");
}

/** Simulate the entire proposal against a single immutable snapshot. Apply replays this same function. */
export function buildPlanChatPreview(input: PlanChatPreviewInput) {
  const { state, week, today, seed, occurredAt, recipes, metadataByRecipeId, contentHashesByRecipeId } = input;
  if (!calendarDate(week) || weekStart(week) !== week || !calendarDate(today)) fail("Choose the week to review.");
  if (!textField(seed, 150) || !Number.isFinite(Date.parse(occurredAt)) || new Date(occurredAt).toISOString() !== occurredAt) fail("Refresh this proposal to review it again.");
  const actions = parsePlanChatActions(input.actions);
  let next = state;
  const changes: string[] = [];
  const end = addDateDays(week, 7);
  for (const [index, action] of actions.entries()) {
    const id = planChatActionId(seed, index);
    const dates = "date" in action ? [action.date] : "from" in action ? [action.from, action.to] : [];
    if (dates.some(day => day < week || day >= end)) fail("Choose dates in the week shown in Plan.");
    function command(intent: KitchenCommandInput, reason: string, commandId = id) {
      const result = applyKitchenCommand(next, { ...intent, expectedRevision: 0, commandId }, { revision: 0 });
      if (result === next) fail(reason);
      next = result;
    }
    function mealAt(date: string) {
      const meal = next.meals[date];
      if (!meal) fail(`There is no dinner on ${date}.`);
      return meal;
    }
    function protect(date: string) {
      const meal = next.meals[date];
      if (meal?.locked || meal?.status === "cooked") fail(`${meal.title} on ${date} is ${meal.locked ? "locked" : "already cooked"}. Choose another date.`);
    }
    function choose(message: string, options: Array<{ label: string; action: PlanChatAction }>): never {
      throw new PlanChatActionError(message, options.map(option => ({ label: option.label,
        actions: actions.map((original, i) => i === index ? option.action : original) })));
    }
    switch (action.kind) {
      case "move": case "swap": {
        if (action.from === action.to) fail("Choose two different days.");
        const meal = mealAt(action.from);
        const target = next.meals[action.to];
        protect(action.from);
        protect(action.to);
        if (action.kind === "move" && target) choose(`${action.to} already has ${target.title}. Would you like to swap the dinners?`, [
          { label: `Swap ${meal.title} and ${target.title}`, action: { ...action, kind: "swap" } },
        ]);
        if (action.kind === "swap" && !target) fail(`There is no dinner on ${action.to} to swap. Ask to move ${meal.title} there instead.`);
        const meals = { ...next.meals, [action.to]: { ...meal, date: action.to } };
        if (target) meals[action.from] = { ...target, date: action.from };
        else delete meals[action.from];
        next = { ...next, meals };
        changes.push(`${meal.title}: ${action.from} → ${action.to}`);
        if (target) changes.push(`${target.title}: ${action.to} → ${action.from}`);
        break;
      }
      case "resize": {
        const meal = mealAt(action.date);
        protect(action.date);
        if (!meal.baseServings && action.unit !== "batches") fail(`${meal.title} has no source serving count. How many recipe batches do you want?`);
        if (meal.baseServings && action.unit === "batches") fail(`${meal.title} is planned in servings. How many servings do you want?`);
        const patch = action.unit === "batches" ? { batches: action.portions } : { servings: action.portions };
        command({ type: "ChangeDinnerAmounts", date: meal.date, expectedMealId: meal.id, patch }, "Those dinner amounts are already saved.");
        changes.push(`${meal.date} · ${meal.title}: ${quantityLabel(meal)} → ${quantityLabel(next.meals[meal.date])}`);
        break;
      }
      case "remove": {
        const meal = mealAt(action.date);
        protect(action.date);
        command({ type: "RemoveDinners", dinners: [{ date: meal.date, expectedMealId: meal.id }] }, "This dinner cannot be removed.");
        changes.push(`${meal.date}: ${meal.title} → empty`);
        break;
      }
      case "place": {
        protect(action.date);
        const recipe = recipes.find(item => item.id === action.recipeId);
        if (!recipe) fail("Choose a recipe from the current catalog.");
        const prior = next.meals[action.date];
        const problem = recipePlacementProblem(prior, recipe);
        if (problem) fail(problem);
        const eligibility = evaluateRecipeConstraints(recipe, metadataByRecipeId[recipe.id], normalizeConstraints(next.cookingProfile ?? DEFAULT_COOKING_PROFILE));
        if (!eligibility.eligible) fail(`${recipe.title} conflicts with your kitchen preferences. ${eligibility.reasons.join(" ")}`);
        const meal = createPlannedMeal(action.date, recipe, true, { id, amounts: next.personalRecipeAmounts?.[recipe.id], contentHash: contentHashesByRecipeId[recipe.id] });
        if (action.portions !== undefined) {
          if (!meal.baseServings) fail(`${recipe.title} has no source serving count. Choose it by recipe batch instead.`);
          meal.servings = action.portions;
        }
        if (Object.values(next.meals).some(item => item.id === id)) fail("Refresh this proposal to choose a fresh dinner.");
        command({ type: "PlaceDinner", meal, expectedMealId: prior?.id ?? null, today }, "This dinner cannot be placed on that day.");
        changes.push(`${meal.date}: ${prior?.title ?? "empty"} → ${meal.title} (${quantityLabel(meal)})`);
        break;
      }
      case "fill": {
        let randomSeed = 0;
        for (const char of id) randomSeed = (Math.imul(31, randomSeed) + char.charCodeAt(0)) >>> 0;
        const fill = buildFillEmptyDaysPreview({ state: next, week, today, recipes, metadataByRecipeId, contentHashesByRecipeId,
          seed: randomSeed, preferReviewedMains: true });
        if (!fill.additions.length) fail("There are no open days with an eligible dinner to add.");
        next = placeDinnersInWeek(next, fill.additions, week, today);
        for (const meal of fill.additions) {
          changes.push(`${meal.date}: empty → ${meal.title} (${quantityLabel(meal)})`);
        }
        break;
      }
      case "pantry_add": {
        const stock = { id, name: action.name.trim(), measure: action.measure.trim() };
        command({ type: "AddPantryBatches", batches: [stock] }, "This pantry batch cannot be added. Check its name and amount.");
        changes.push(`Add a new pantry batch: ${batchLabel(stock)}.`);
        break;
      }
      case "pantry_set": {
        const options = next.pantry.filter(stock => canonicalIngredient(stock.name) === canonicalIngredient(action.name)
          && (!action.batchId || stock.id === action.batchId));
        if (!options.length) fail(`There is no matching ${action.name} batch to adjust. You can add a new batch instead.`);
        if (options.length > 50) fail(`There are ${options.length} matching batches. Open ${action.name} in Pantry to select the batch to adjust.`);
        if (options.length > 1) choose(`Which ${action.name} batch do you mean?`, options.map((batch, i) => ({
          label: `Batch ${i + 1} · ${batchLabel(batch)}`, action: { ...action, batchId: batch.id },
        })));
        const snapshot = options[0], replacement = { ...snapshot, measure: action.measure.trim() };
        command({ type: "ReplacePantryBatch", snapshot, replacement }, "This batch already has that amount or can no longer be changed.");
        changes.push(`${batchLabel(snapshot)} → ${replacement.measure || "amount unknown"}`);
        break;
      }
      case "check": case "purchase": {
        const matches = shoppingForWeek(next, week, today).filter(item => canonicalIngredient(item.name) === canonicalIngredient(action.name)
          && (!action.itemKey || action.itemKey === item.key));
        if (!matches.length) fail(`${action.name} has no matching row on this week’s shopping list. To record extra stock, ask to add it to the pantry.`);
        if (matches.length > 50) fail(`Open Shopping to select among the ${matches.length} matching rows for ${action.name}.`);
        if (matches.length > 1) choose(`Which shopping row for ${action.name} do you mean?`, matches.map((item, i) => ({
          label: `Row ${i + 1} · ${item.name} · ${item.measure} · ${item.recipeTitles.join(", ")}`.slice(0, 500), action: { ...action, itemKey: item.key },
        })));
        const item = matches[0], checked = Boolean(next.shoppingChecked[item.key]);
        if (action.kind === "check") {
          command({ type: "SetShoppingBought", key: item.key, bought: action.bought }, `${item.name} is already ${action.bought ? "checked" : "on the to-buy list"}.`);
          changes.push(`${item.name} · ${item.measure}: ${action.bought ? "to buy → Bought" : "Bought → to buy"}. Pantry stock stays the same.`);
          break;
        }
        const amountProblem = purchaseDraftProblems({ measure: action.measure }).measure;
        if (amountProblem) fail(amountProblem);
        const currentCycle = next.shoppingCycles?.[item.key];
        const previous = next.shoppingPurchases?.find(receipt => receipt.items.some(row => row.key === item.key && row.cycleId === currentCycle));
        const previousItem = previous?.items.find(row => row.key === item.key && row.cycleId === currentCycle);
        if (checked && previous && previousItem) {
          command({ type: "BeginPurchaseCycle", bought: true, previous: { purchaseId: previous.id, key: item.key, cycleId: currentCycle, pantryId: previousItem.pantry.id } },
            "This purchase changed. Review the current shopping list.", id + "-bought");
        } else if (!checked) {
          command({ type: "SetShoppingBought", key: item.key, bought: true }, "This shopping item changed.", automaticPurchaseCheckId(id));
        }
        command({ type: "RecordPurchase", week, today, occurredAt, drafts: [{ name: item.name, key: item.key, cycleId: next.shoppingCycles?.[item.key], pantryId: id + "-stock", measure: action.measure }] },
          "The actual purchase cannot be recorded. Check the shopping row and amount.");
        changes.push(`Record ${previous ? "another " : ""}purchase of ${action.measure} ${item.name} and add it as a new pantry batch.`);
        break;
      }
      case "complete": {
        const meal = mealAt(action.date);
        if (meal.status === "cooked") fail(`${meal.title} is already cooked.`);
        command({ type: "CompleteDinner", date: meal.date, expectedMealId: meal.id, expectedFingerprint: plannedDinnerFingerprint(meal),
          deductStock: action.deductStock === true, occurredAt, today }, "This dinner cannot be marked cooked.");
        changes.push(`${meal.date} · ${meal.title}: planned → cooked.`);
        const deductions = next.meals[meal.date].completion?.deductions ?? [];
        for (const row of deductions) changes.push(`${row.name}: ${row.before} → ${row.after} in pantry.`);
        if (!deductions.length) changes.push("Pantry stock stays the same.");
        break;
      }
      case "undo_cooked": {
        const meal = mealAt(action.date);
        const priorPantry = new Map(next.pantry.map(row => [row.id, row]));
        const problem = undoMealProblem(next, meal.date);
        if (problem) fail(problem);
        command({ type: "UndoDinner", date: meal.date, expectedMealId: meal.id, expectedCompletionId: meal.completion?.id ?? null }, "This dinner cannot be restored.");
        changes.push(`${meal.date} · ${meal.title}: cooked → planned.`);
        for (const restored of next.pantry) {
          const prior = priorPantry.get(restored.id);
          if (restored.measure !== prior?.measure) changes.push(`${restored.name}: ${prior?.measure ?? "new batch"} → ${restored.measure} in pantry.`);
        }
        break;
      }
    }
  }
  validateKitchenState(next);
  return { next, changes, shoppingDelta: shoppingListDelta(mealsForShoppingWeek(state.meals, week), mealsForShoppingWeek(next.meals, week),
    state.pantry, today, next.pantry) };
}
