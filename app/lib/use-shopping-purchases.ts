"use client";

import { useCallback, useMemo, useState } from "react";
import type { PurchaseRecovery } from "./purchase-recovery";
import type { KitchenCommandSender } from "./kitchen-commands";
import { shoppingMealFor, type ShoppingDinner } from "./kitchen-navigation";
import type { KitchenState, PlannedMeal } from "./kitchen-types";
import { checkBeforeBuying } from "./shopping-export";
import { purchasePreviewProblem, shoppingForWeek, unappliedBoughtItems, type PurchaseDraft } from "./shopping-purchases";

interface ShoppingPurchasesOptions {
  kitchen: {
    state: KitchenState;
    command: KitchenCommandSender;
    ready: boolean;
    pendingPurchases: ReadonlySet<string>;
    purchaseRecovery: PurchaseRecovery | null;
  };
  week: string;
  today: string;
  active: boolean;
}

export function useShoppingPurchases({ kitchen, week, today, active }: ShoppingPurchasesOptions) {
  const [purchaseItems, setPurchaseItems] = useState<ReturnType<typeof shoppingForWeek> | null>(null);
  const [confirmedPurchaseBatchId, setConfirmedPurchaseBatchId] = useState<string | null>(null);
  const [shoppingDinner, setShoppingDinner] = useState<ShoppingDinner | null>(null);
  const shoppingMeal = shoppingMealFor(shoppingDinner, week, kitchen.state.meals);
  if (active && kitchen.ready && shoppingDinner && !shoppingMeal) {
    setShoppingDinner(null);
    setPurchaseItems(null);
    setConfirmedPurchaseBatchId(null);
  }

  // Navigation counts always describe the week, even when the list is scoped to one dinner.
  const shoppingItems = useMemo(() => shoppingForWeek(kitchen.state, week, today), [kitchen.state, week, today]);
  const uncheckedShopping = shoppingItems.filter(item => !kitchen.state.shoppingChecked[item.key]);
  const toCheckCount = uncheckedShopping.filter(checkBeforeBuying).length;
  const shoppingCount = uncheckedShopping.length - toCheckCount;
  const shoppingBadge = { value: uncheckedShopping.length, text: `${shoppingCount} ${shoppingCount === 1 ? "item" : "items"} to buy${toCheckCount ? `, ${toCheckCount} to check` : ""}` };
  const visibleShoppingItems = shoppingMeal && shoppingDinner?.scope === "dinner"
    ? shoppingItems.filter(item => item.mealDates.includes(shoppingMeal.date)) : shoppingItems;
  const boughtForReview = active ? unappliedBoughtItems(kitchen.state, visibleShoppingItems) : [];
  const weekPurchases = (kitchen.state.shoppingPurchases ?? []).filter((purchase) => purchase.week === week);
  const candidate = confirmedPurchaseBatchId
    ? weekPurchases.find(purchase => purchase.items.some(item => item.pantry.id === confirmedPurchaseBatchId))
    : undefined;

  const recovery = kitchen.purchaseRecovery;
  // A retry has its own outcome. Retire its initial optimistic confirmation
  // so a later edit cannot put that notice back or steal focus.
  if (candidate && candidate.id === recovery?.commandId && recovery.status !== "pending") {
    setConfirmedPurchaseBatchId(null);
  }
  const confirmedPurchase = candidate && !kitchen.pendingPurchases.has(candidate.id) && candidate.id !== recovery?.commandId
    ? candidate : undefined;

  const restoreShopping = useCallback((dinner: ShoppingDinner | null) => {
    setPurchaseItems(null);
    setConfirmedPurchaseBatchId(null);
    setShoppingDinner(dinner);
  }, []);

  function openForMeal(meal?: PlannedMeal, from?: PlannedMeal) {
    const receipt = from?.completion && { date: from.date, mealId: from.id, completionId: from.completion.id };
    setShoppingDinner(meal?.status === "planned" ? { date: meal.date, mealId: meal.id, scope: "dinner", receipt } : null);
    setConfirmedPurchaseBatchId(null);
  }

  function setScope(scope: ShoppingDinner["scope"]) {
    if (!shoppingDinner) return;
    if (scope !== shoppingDinner.scope) setConfirmedPurchaseBatchId(null);
    setShoppingDinner({ ...shoppingDinner, scope });
  }

  function beginPreview() {
    setConfirmedPurchaseBatchId(null);
    setPurchaseItems(boughtForReview);
  }

  function confirmPurchases(drafts: PurchaseDraft[]): boolean | string {
    if (shoppingDinner?.scope === "dinner" && drafts.some(draft => !visibleShoppingItems.some(item => item.key === draft.key))) {
      return "Shopping for this dinner changed. Close this review and check its bought items again.";
    }
    const error = purchasePreviewProblem(kitchen.state, week, today, drafts);
    if (error) return error;
    if (!kitchen.command({ type: "RecordPurchase", week, today, drafts, occurredAt: new Date().toISOString() })) return false;
    setConfirmedPurchaseBatchId(drafts[0].pantryId);
    setPurchaseItems(null);
    return true;
  }

  return {
    shoppingDinner, shoppingMeal, openForMeal, restoreShopping, setScope, shoppingCount, shoppingBadge,
    visibleShoppingItems, weekPurchases: weekPurchases.filter(purchase => !kitchen.pendingPurchases.has(purchase.id)), confirmedPurchase, reviewCount: boughtForReview.length,
    purchaseItems, beginPreview, closePreview: () => setPurchaseItems(null), confirmPurchases,
  };
}
