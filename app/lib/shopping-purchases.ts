import type { KitchenState, PantryLocation, PantryStock, PlannedMeal, ShoppingPurchase } from "./kitchen-types";
import { allocateStockForMeals, buildShoppingList, pantryStockEligibility, parseMeasure, type ShoppingItem } from "./quantities";
import { addDateDays } from "./kitchen-state";
import { measureInputProblem, pantryLocationInputProblem } from "./kitchen-validation";

export interface PurchaseDraft { key: string; cycleId?: string; name: string; measure: string; useBy?: string; location?: PantryLocation; pantryId: string }

export interface ShoppingPurchaseSelection { purchaseId: string; key: string; cycleId?: string; pantryId: string }

export function mealsForShoppingWeek(meals: KitchenState["meals"], week: string) {
  const end = addDateDays(week, 7);
  return Object.values(meals).filter(meal => meal.date >= week && meal.date < end);
}

export function shoppingForWeek(state: KitchenState, week: string, today: string): ShoppingItem[] {
  return buildShoppingList(mealsForShoppingWeek(state.meals, week), state.pantry, today)
    .map((item) => ({ ...item, key: `${week}:${item.key}` }));
}

/** Placing or resizing dinner can bring back a shortage already purchased and used earlier this week. */
export function placeDinnersInWeek(state: KitchenState, dinners: PlannedMeal[], week: string, today?: string): KitchenState {
  const meals = { ...state.meals, ...Object.fromEntries(dinners.map(meal => [meal.date, meal])) };
  const next = { ...state, meals };
  // Older queued commands have no captured shopping date. Replay their original behavior.
  return today ? reopenShoppingShortages(state, next, week, today) : next;
}

/** Reopen previously purchased shortages that return after a change to this week's dinners. */
export function reopenShoppingShortages(state: KitchenState, next: KitchenState, week: string, today: string): KitchenState {
  if (!next.shoppingPurchases?.length) return next;
  const purchases = new Map<string, PantryStock>();
  for (const receipt of next.shoppingPurchases) {
    if (receipt.week !== week) continue;
    for (const item of receipt.items) {
      if (next.shoppingChecked[item.key] && item.cycleId === next.shoppingCycles?.[item.key]) purchases.set(item.key, item.pantry);
    }
  }
  if (!purchases.size) return next;
  for (const item of shoppingForWeek(state, week, today)) purchases.delete(item.key);
  if (!purchases.size) return next;

  let remaining: PantryStock[] | undefined;
  let checked = next.shoppingChecked;
  for (const item of shoppingForWeek(next, week, today)) {
    const batch = purchases.get(item.key);
    if (!batch) continue;
    // Keep a cup bought for a gram requirement under review only if the
    // whole purchased batch remains available after this week's reservations.
    const required = parseMeasure(item.requiredMeasure);
    if (item.needsReview && (!required || parseMeasure(batch.measure)?.dimension !== required.dimension)) {
      remaining ??= allocateStockForMeals(mealsForShoppingWeek(next.meals, week), next.pantry, today).pantry;
      if (sameStock(remaining.find(stock => stock.id === batch.id), batch)
        && item.mealDates.every(date => pantryStockEligibility(batch, date > today ? date : today).eligible)) continue;
    }
    if (checked === next.shoppingChecked) checked = { ...checked };
    delete checked[item.key];
  }
  return checked === next.shoppingChecked ? next : { ...next, shoppingChecked: checked };
}

export function unappliedBoughtItems(state: KitchenState, items: ShoppingItem[]): ShoppingItem[] {
  const applied = new Set(state.shoppingPurchases?.flatMap((purchase) => purchase.items.map((item) => purchaseIdentity(item.key, item.cycleId))));
  return items.filter((item) => state.shoppingChecked[item.key] && !applied.has(purchaseIdentity(item.key, state.shoppingCycles?.[item.key])));
}

function purchaseIdentity(key: string, cycleId?: string): string {
  return JSON.stringify([key, cycleId ?? null]);
}

/** Retried events keep their identity; marking an item bought again starts a new purchase. */
export function setShoppingItemBought(state: KitchenState, key: string, bought: boolean, cycleId: string): KitchenState {
  if (Boolean(state.shoppingChecked[key]) === bought) return state;
  return { ...state, shoppingChecked: { ...state.shoppingChecked, [key]: bought },
    ...(bought ? { shoppingCycles: { ...state.shoppingCycles, [key]: cycleId } } : {}) };
}

/** Select the displayed receipt/batch, not whichever cycle is current when a stale event runs. */
export function beginShoppingPurchaseCycle(state: KitchenState, previous: ShoppingPurchaseSelection, cycleId: string, bought: boolean): KitchenState {
  if (!state.shoppingChecked[previous.key] || state.shoppingCycles?.[previous.key] !== previous.cycleId
    || !cycleId.trim() || cycleId.length > 200 || cycleId === previous.cycleId) return state;
  const receipt = state.shoppingPurchases?.find((purchase) => purchase.id === previous.purchaseId);
  if (!receipt?.items.some((item) => item.key === previous.key && item.cycleId === previous.cycleId && item.pantry.id === previous.pantryId)
    || state.shoppingPurchases?.some((purchase) => purchase.items.some((item) => item.key === previous.key && item.cycleId === cycleId))) return state;
  return { ...state, shoppingChecked: { ...state.shoppingChecked, [previous.key]: bought },
    shoppingCycles: { ...state.shoppingCycles, [previous.key]: cycleId } };
}

export function purchaseDraftProblems(draft: Pick<PurchaseDraft, "measure" | "useBy" | "location">): { measure: string; useBy: string; location: string } {
  const measure = measureInputProblem(draft.measure)
    || (parseMeasure(draft.measure)?.quantity === 0 ? "Enter a positive purchased amount, or leave an unknown amount blank." : "");
  let useBy = "";
  if (draft.useBy !== undefined && draft.useBy !== "") {
    const date = new Date(`${draft.useBy}T00:00:00.000Z`);
    if (typeof draft.useBy !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(draft.useBy) || Number(draft.useBy.slice(0, 4)) < 1
      || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== draft.useBy) useBy = "Enter a valid use-by date in YYYY-MM-DD format, or leave it blank.";
  }
  return { measure, useBy, location: pantryLocationInputProblem(draft.location) };
}

export function purchasePreviewProblem(state: KitchenState, week: string, today: string, drafts: PurchaseDraft[]): string {
  if (!drafts.length) return "Choose bought items to add.";
  if (state.pantry.length + drafts.length > 500) return "Make room in your pantry before adding these purchases.";
  if ((state.shoppingPurchases?.length ?? 0) >= 500 || (state.shoppingPurchases?.reduce((sum, p) => sum + p.items.length, 0) ?? 0) + drafts.length > 3_000) return "Export a backup and review your purchase history before adding more purchases.";
  const available = new Map(unappliedBoughtItems(state, shoppingForWeek(state, week, today)).map((item) => [item.key, item]));
  const keys = new Set<string>(), ids = new Set([...state.pantry.map((item) => item.id), ...(state.shoppingPurchases?.flatMap((purchase) => purchase.items.map((item) => item.pantry.id)) ?? [])]);
  for (const draft of drafts) {
    const source = available.get(draft.key);
    if (!source || source.name !== draft.name || draft.cycleId !== state.shoppingCycles?.[draft.key] || keys.has(draft.key) || ids.has(draft.pantryId)) return "Shopping or pantry changed. Close this preview and review the current bought items.";
    keys.add(draft.key); ids.add(draft.pantryId);
    const problems = purchaseDraftProblems(draft);
    if (problems.measure || problems.useBy || problems.location) return problems.measure || problems.useBy || problems.location;
  }
  return "";
}

/** Add separate batches: never merge an unknown amount, preparation or expiry. */
export function applyBoughtItems(state: KitchenState, week: string, today: string, drafts: PurchaseDraft[], id: string, at: string): KitchenState {
  if (state.shoppingPurchases?.some((purchase) => purchase.id === id) || purchasePreviewProblem(state, week, today, drafts)) return state;
  const items = drafts.map((draft) => ({ key: draft.key, ...(draft.cycleId ? { cycleId: draft.cycleId } : {}),
    pantry: { id: draft.pantryId, name: draft.name, measure: draft.measure.trim(), ...(draft.useBy ? { useBy: draft.useBy } : {}),
      ...(draft.location ? { location: draft.location } : {}) } }));
  return { ...state, pantry: [...state.pantry, ...items.map((item) => item.pantry)],
    shoppingPurchases: [...(state.shoppingPurchases ?? []), { id, week, at, items }] };
}

function sameStock(current: PantryStock | undefined, original: PantryStock): boolean {
  if (!current || current.name !== original.name || current.useBy !== original.useBy || current.location !== original.location) return false;
  if (current.measure === original.measure) return true;
  const amount = parseMeasure(current.measure), purchased = parseMeasure(original.measure);
  // Cooking undo can normalize units. Unknown notes must still match verbatim.
  return Boolean(amount && purchased && amount.dimension === purchased.dimension && amount.unit === purchased.unit
    && amount.quantity === purchased.quantity);
}

export function purchaseUndoProblem(state: KitchenState, purchase: ShoppingPurchase): string {
  const recorded = state.shoppingPurchases?.find((item) => item.id === purchase.id);
  if (!recorded) return "This purchase has already been undone.";
  if (recorded.items.some((item) => !sameStock(state.pantry.find((stock) => stock.id === item.pantry.id), item.pantry))) return "Purchased stock has been edited, removed or used. Adjust it in Pantry to keep later changes.";
  return "";
}

export function undoPurchase(state: KitchenState, id: string): KitchenState {
  const purchase = state.shoppingPurchases?.find((item) => item.id === id);
  if (!purchase || purchaseUndoProblem(state, purchase)) return state;
  const ids = new Set(purchase.items.map((item) => item.pantry.id));
  return { ...state, pantry: state.pantry.filter((stock) => !ids.has(stock.id)), shoppingPurchases: state.shoppingPurchases!.filter((item) => item.id !== id) };
}
