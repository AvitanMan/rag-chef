import type { ChickpeaForm, CitrusFruit, CookingProfile, KitchenState, PantryStock, PersonalRecipeAmounts, PlannedMeal } from "./kitchen-types";
import { isChickpeaForm, mealScale } from "./kitchen-types";
import { addDateDays, dinnerSelectionStatus, weekStart } from "./kitchen-state";
import { plannedDinnerFingerprint } from "./cooking-session";
import { allocateStockForMeals, chickpeaFormMeasure, citrusPreparation, completeMeal, dinnerChickpeaReviews, resolvedMealIngredients, undoMeal } from "./quantities";
import { applyBoughtItems, beginShoppingPurchaseCycle, canUndoShoppingCheck, placeDinnersInWeek, setShoppingItemBought, undoPurchase, type PurchaseDraft, type ShoppingPurchaseSelection } from "./shopping-purchases";
import { replacePantryBatch, samePantryBatch, undoPantryBatch, type PantryBatchChange } from "./pantry-browser";
import { pantryInputProblem } from "./pantry-input";
import { recipePlacementProblem } from "./recipe-comparison";
import { chickpeaAmountInputProblem, isCitrusFruit, validateKitchenState } from "./kitchen-validation";

export type DinnerAmountsPatch = Partial<Pick<PlannedMeal, "baseServings" | "servings" | "batches" | "ingredientOverrides">> & {
  /** A final amount typed for a selected chickpea form belongs to that reviewed dinner. */
  expectedChickpeaBasis?: string;
};
export type KitchenCommandInput =
  | { type: "ChangeDinnerAmounts"; date: string; expectedMealId: string; patch: DinnerAmountsPatch }
  | { type: "SetDinnerCitrusChoice"; date: string; expectedMealId: string; fruit: CitrusFruit; basis: string; count: number | null | "remove"; today: string }
  | { type: "SetDinnerChickpeaChoice"; date: string; expectedMealId: string; ingredientIndex: number; expectedBasis: string; form: ChickpeaForm; useSavedAmount?: boolean }
  | { type: "SetDinnerLocked"; date: string; expectedMealId: string; locked: boolean }
  | { type: "PlaceDinner"; meal: PlannedMeal; expectedMealId: string | null; today?: string }
  | { type: "CompleteDinner"; date: string; expectedMealId: string; expectedFingerprint: string; deductStock: boolean; occurredAt: string; today: string }
  | { type: "UndoDinner"; date: string; expectedMealId: string; expectedCompletionId: string | null }
  | { type: "RecordPurchase"; week: string; today: string; drafts: PurchaseDraft[]; occurredAt: string }
  | { type: "UndoPurchase"; purchaseId: string }
  | { type: "ReplacePantryBatch"; snapshot: PantryStock; replacement: PantryStock }
  | { type: "UndoPantryBatch"; change: PantryBatchChange }
  | { type: "AddPantryBatches"; batches: PantryStock[] }
  | { type: "RemovePantryBatch"; snapshot: PantryStock }
  | { type: "RemoveDinners"; dinners: Array<{ date: string; expectedMealId: string }> }
  | { type: "RestoreRemoved"; pantry: PantryStock[]; meals: PlannedMeal[] }
  | { type: "SetFavorite"; recipeId: string; favorite: boolean }
  | { type: "SetCookingProfile"; profile: CookingProfile }
  | { type: "SetPersonalRecipeAmounts"; recipeId: string; amounts?: PersonalRecipeAmounts }
  | { type: "SetShoppingBought"; key: string; bought: boolean }
  | { type: "UndoShoppingCheck"; key: string; cycleId: string }
  | { type: "BeginPurchaseCycle"; previous: ShoppingPurchaseSelection; bought: boolean }
  | { type: "UncheckShoppingWeek"; week: string };

export type KitchenCommand = KitchenCommandInput & { commandId: string; expectedRevision: number };
/** True only when the command advances the local kitchen and enters its save queue. */
export type KitchenCommandSender = (command: KitchenCommandInput, commandId?: string) => boolean;

const amountKeys = new Set(["baseServings", "servings", "batches", "ingredientOverrides", "expectedChickpeaBasis"]);
const validId = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim()) && value.length <= 200;
const validShoppingKey = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim()) && value.length <= 500;
function validTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Apply one domain intent to an immutable snapshot. IDs, dates and timestamps
 * come from the caller; this reducer reads no clock, storage, network or random
 * source. A stale/invalid/protected command returns the original object.
 *
 * expectedRevision is a snapshot precondition, not a durable replay ledger.
 * The server must still compare-and-swap its write after reducing the command.
 */
export function applyKitchenCommand(state: KitchenState, command: KitchenCommand, context: { revision: number; canEditProfile?: boolean }): KitchenState {
  try {
    if (!command || !validId(command.commandId) || !Number.isSafeInteger(command.expectedRevision)
      || command.expectedRevision < 0 || command.expectedRevision >= Number.MAX_SAFE_INTEGER || command.expectedRevision !== context.revision) return state;
    const next = reduceKitchenCommand(state, command, context);
    if (next === state) return state;
    validateKitchenState(next);
    return JSON.stringify(next) === JSON.stringify(state) ? state : next;
  } catch {
    // Validation and malformed payloads cannot partially apply an operation.
    return state;
  }
}

function reduceKitchenCommand(state: KitchenState, command: KitchenCommand, context: { canEditProfile?: boolean }): KitchenState {
  switch (command.type) {
    case "ChangeDinnerAmounts": {
      const meal = state.meals[command.date];
      if (!meal || meal.id !== command.expectedMealId || meal.locked || meal.status === "cooked"
        || !command.patch || Array.isArray(command.patch) || Object.keys(command.patch).some(key => !amountKeys.has(key))) return state;
      const { expectedChickpeaBasis, ...amounts } = structuredClone(command.patch);
      const next = { ...meal, ...amounts };
      if (amounts.ingredientOverrides || expectedChickpeaBasis !== undefined) {
        const reviewed = expectedChickpeaBasis === undefined ? undefined
          : dinnerChickpeaReviews(meal).find(row => row.form && row.basis === expectedChickpeaBasis);
        if (expectedChickpeaBasis !== undefined && (!reviewed || !amounts.ingredientOverrides)) return state;
        if (reviewed?.form && chickpeaAmountInputProblem(reviewed.form, next.ingredientOverrides[reviewed.ingredientIndex] ?? "", reviewed)) return state;
        if (meal.chickpeaChoices?.some(({ ingredientIndex }) => ingredientIndex !== reviewed?.ingredientIndex
          && meal.ingredientOverrides[ingredientIndex] !== next.ingredientOverrides[ingredientIndex])) return state;
        if (reviewed) next.chickpeaChoices = meal.chickpeaChoices!.map(choice => {
          if (choice.ingredientIndex !== reviewed.ingredientIndex) return choice;
          const changed = { ...choice };
          if (next.ingredientOverrides[choice.ingredientIndex]?.trim()) changed.useSavedAmount = true;
          else delete changed.useSavedAmount;
          return changed;
        });
      }
      if (meal.citrusChoices?.length) {
        const before = resolvedMealIngredients(meal), after = resolvedMealIngredients(next);
        const scaleChanged = mealScale(meal) !== mealScale(next);
        next.citrusChoices = meal.citrusChoices.filter(({ fruit }) => before.every((line, index) =>
          citrusPreparation(line.name)?.fruit !== fruit || (line.measure === after[index].measure && line.needsReview === after[index].needsReview
            && !(scaleChanged && line.needsReview && !Object.hasOwn(next.ingredientOverrides, String(index))))));
        if (!next.citrusChoices.length) delete next.citrusChoices;
      }
      return { ...state, meals: { ...state.meals, [command.date]: next } };
    }
    case "SetDinnerChickpeaChoice": {
      const { date, expectedMealId, ingredientIndex, expectedBasis, form, useSavedAmount } = command;
      const meal = state.meals[date];
      if (!meal || meal.id !== expectedMealId || meal.locked || meal.status === "cooked"
        || !isChickpeaForm(form) || (useSavedAmount !== undefined && typeof useSavedAmount !== "boolean")) return state;
      const review = dinnerChickpeaReviews(meal).find(row => row.ingredientIndex === ingredientIndex);
      if (!review || review.basis !== expectedBasis || !chickpeaFormMeasure(review, form)) return state;
      if (useSavedAmount && (!review.savedAmount || review.cannedMeasure && chickpeaAmountInputProblem(form, review.savedAmount, review))) return state;
      const choices = (meal.chickpeaChoices ?? []).filter(choice => choice.ingredientIndex !== ingredientIndex);
      choices.push({ ingredientIndex, sourceName: review.sourceName, form, ...(useSavedAmount ? { useSavedAmount: true } : {}) });
      choices.sort((a, b) => a.ingredientIndex - b.ingredientIndex);
      return { ...state, meals: { ...state.meals, [date]: { ...meal, chickpeaChoices: choices } } };
    }
    case "SetDinnerCitrusChoice": {
      const { fruit, basis, count, today } = command;
      const meal = state.meals[command.date];
      if (!meal || meal.id !== command.expectedMealId || meal.locked || meal.status === "cooked"
        || !isCitrusFruit(fruit) || !validDate(today)) return state;
      const choices = (meal.citrusChoices ?? []).filter(choice => choice.fruit !== fruit);
      if (count === "remove") {
        if (!meal.citrusChoices?.some(choice => choice.fruit === fruit && choice.basis === basis)) return state;
      } else {
        choices.push({ fruit, basis, count });
      }
      const next = { ...meal };
      if (choices.length) next.citrusChoices = choices.sort((a, b) => a.fruit.localeCompare(b.fruit));
      else delete next.citrusChoices;
      const meals = { ...state.meals, [meal.date]: next };
      if (count !== "remove") {
        // Recalculate the proposed choice against the same reservations as Shopping.
        const start = weekStart(meal.date), end = addDateDays(start, 7);
        const dinners = Object.values(meals).filter(dinner => dinner.date >= start && dinner.date < end);
        const allocation = allocateStockForMeals(dinners, state.pantry, today).allocations.find(row => row.mealId === meal.id);
        const review = allocation?.citrusReviews.find(row => row.fruit === fruit);
        if (!review || review.basis !== basis || review.status !== (count === null ? "buy" : "confirmed")) return state;
      }
      return { ...state, meals };
    }
    case "SetDinnerLocked": {
      const meal = state.meals[command.date];
      if (!meal || meal.id !== command.expectedMealId || meal.status === "cooked" || typeof command.locked !== "boolean" || meal.locked === command.locked) return state;
      return { ...state, meals: { ...state.meals, [command.date]: { ...meal, locked: command.locked } } };
    }
    case "PlaceDinner": {
      const meal = structuredClone(command.meal);
      if (!validId(meal.id) || !validDate(meal.date) || meal.id === command.expectedMealId
        || (command.today !== undefined && !validDate(command.today))
        || dinnerSelectionStatus(state.meals, meal.date, command.expectedMealId) !== "available"
        || recipePlacementProblem(state.meals[meal.date], meal.recipe)) return state;
      meal.status = "planned"; meal.locked = false; delete meal.completion; delete meal.citrusChoices; delete meal.chickpeaChoices;
      return placeDinnersInWeek(state, [meal], weekStart(meal.date), command.today);
    }
    case "CompleteDinner": {
      const meal = state.meals[command.date];
      if (!meal || meal.id !== command.expectedMealId || meal.status === "cooked" || typeof command.deductStock !== "boolean"
        || !validDate(command.today) || !validTimestamp(command.occurredAt) || plannedDinnerFingerprint(meal) !== command.expectedFingerprint) return state;
      const next = completeMeal(state, command.date, command.deductStock, command.occurredAt, command.today);
      const completed = next.meals[command.date];
      // A second cooking after Undo is a distinct completion. Keep imported
      // retained receipts intact, but give each new command its own identity.
      if (next === state || meal.completion || !completed.completion) return next;
      return { ...next, meals: { ...next.meals, [command.date]: { ...completed, completion: { ...completed.completion, id: command.commandId } } } };
    }
    case "UndoDinner": {
      const meal = state.meals[command.date];
      if (!meal || meal.id !== command.expectedMealId || (meal.completion?.id ?? null) !== command.expectedCompletionId) return state;
      return undoMeal(state, command.date);
    }
    case "RecordPurchase":
      if (!validDate(command.week) || !validDate(command.today) || !validTimestamp(command.occurredAt)) return state;
      return applyBoughtItems(state, command.week, command.today, command.drafts, command.commandId, command.occurredAt);
    case "UndoPurchase": return undoPurchase(state, command.purchaseId);
    case "ReplacePantryBatch": return replacePantryBatch(state, command.snapshot, command.replacement);
    case "UndoPantryBatch": return undoPantryBatch(state, command.change);
    case "AddPantryBatches":
      if (!Array.isArray(command.batches) || !command.batches.length || pantryInputProblem(command.batches, state.pantry)) return state;
      return { ...state, pantry: [...state.pantry, ...structuredClone(command.batches)] };
    case "RemovePantryBatch":
      if (!samePantryBatch(state.pantry.find(stock => stock.id === command.snapshot.id), command.snapshot)) return state;
      return { ...state, pantry: state.pantry.filter(stock => stock.id !== command.snapshot.id) };
    case "RemoveDinners": {
      const eligible = new Map(command.dinners.map(dinner => [dinner.date, dinner.expectedMealId]));
      return { ...state, meals: Object.fromEntries(Object.entries(state.meals).filter(([date, meal]) => eligible.get(date) !== meal.id || meal.locked || meal.status === "cooked")) };
    }
    case "RestoreRemoved": {
      const pantry = command.pantry.filter(stock => !state.pantry.some(current => current.id === stock.id));
      const meals = command.meals.filter(meal => !state.meals[meal.date]);
      return { ...state, pantry: [...state.pantry, ...structuredClone(pantry)], meals: { ...state.meals, ...Object.fromEntries(structuredClone(meals).map(meal => [meal.date, meal])) } };
    }
    case "SetFavorite": {
      if (!validId(command.recipeId) || typeof command.favorite !== "boolean") return state;
      const favorites = state.favoriteRecipeIds ?? [];
      return { ...state, favoriteRecipeIds: command.favorite ? [...new Set([...favorites, command.recipeId])] : favorites.filter(id => id !== command.recipeId) };
    }
    case "SetCookingProfile":
      if (context.canEditProfile === false) return state;
      return { ...state, cookingProfile: structuredClone(command.profile) };
    case "SetPersonalRecipeAmounts": {
      if (!validId(command.recipeId)) return state;
      const personalRecipeAmounts = { ...state.personalRecipeAmounts };
      if (command.amounts) personalRecipeAmounts[command.recipeId] = structuredClone(command.amounts);
      else delete personalRecipeAmounts[command.recipeId];
      return { ...state, personalRecipeAmounts };
    }
    case "SetShoppingBought":
      if (!validShoppingKey(command.key) || typeof command.bought !== "boolean") return state;
      return setShoppingItemBought(state, command.key, command.bought, command.commandId);
    case "UndoShoppingCheck":
      if (!validShoppingKey(command.key) || !validId(command.cycleId) || !canUndoShoppingCheck(state, command.key, command.cycleId)) return state;
      return setShoppingItemBought(state, command.key, false, command.cycleId);
    case "BeginPurchaseCycle":
      if (typeof command.bought !== "boolean") return state;
      return beginShoppingPurchaseCycle(state, command.previous, command.commandId, command.bought);
    case "UncheckShoppingWeek":
      if (!validDate(command.week)) return state;
      return { ...state, shoppingChecked: Object.fromEntries(Object.entries(state.shoppingChecked).filter(([key]) => !key.startsWith(`${command.week}:`))) };
    default: return state;
  }
}
