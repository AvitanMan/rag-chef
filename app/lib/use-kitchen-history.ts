"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useAppSession } from "./app-session";
import {
  restoreNavigationEntry, shoppingMealFor, type ChefFlow, type NavigationEntry, type NavigationSection,
  type OpenRecipeDetail, type ShoppingDinner, type View,
} from "./kitchen-navigation";
import type { KitchenState } from "./kitchen-types";
import type { PantryLocationFilter } from "./pantry-location";
import { householdDate } from "./private-storage";
import type { Recipe } from "./recipe-types";
import type { PantryFilter } from "./use-soon";

interface KitchenHistoryOptions {
  hydrated: boolean;
  kitchenRef: RefObject<{ state: KitchenState }>;
  catalogRecipes: Recipe[];
  view: View;
  chefFlow: ChefFlow;
  useSoonId: string | null;
  activeUseSoonId: string | null;
  pantryFilter: PantryFilter;
  pantryFocusId: string | null;
  selectedIngredients: string[];
  pantryStorage: PantryLocationFilter;
  week: string;
  shoppingDinner: ShoppingDinner | null;
  recipeDrawer: OpenRecipeDetail | null;
  onRestoreDetail: (detail: OpenRecipeDetail | null) => void;
  onRestoreSection: (section: NavigationSection, currentDate: string) => void;
}

function readSnapshot(serialized: string): NavigationEntry | null {
  return serialized ? JSON.parse(serialized) : null;
}

export function useKitchenHistory({
  hydrated, kitchenRef, catalogRecipes, view, chefFlow, useSoonId, activeUseSoonId, pantryFilter, pantryFocusId,
  selectedIngredients, pantryStorage, week, shoppingDinner, recipeDrawer, onRestoreDetail, onRestoreSection,
}: KitchenHistoryOptions) {
  const { session, tab: privateTabStorage } = useAppSession();
  const hosted = session.mode === "hosted";
  const navigationSnapshot = useRef("");
  const closingDetail = useRef(false);
  const latestTraversal = useRef(0);
  const [renderedTraversal, setRenderedTraversal] = useState(0);

  const backFromRecipeDetail = useCallback(() => {
    if (!closingDetail.current) {
      closingDetail.current = true;
      window.history.back();
    }
  }, []);

  const writeNavigation = useCallback((entry: NavigationEntry, replace: boolean) => {
    const serialized = JSON.stringify(entry);
    const state = { ...window.history.state };
    try {
      if (hosted) {
        const id = crypto.randomUUID();
        privateTabStorage.setItem(`navigation:${id}`, serialized);
        delete state.ragChefNavigation;
        state.ragChefNavigationRef = id;
      } else state.ragChefNavigation = entry;
      window.history[replace ? "replaceState" : "pushState"](state, "");
      navigationSnapshot.current = serialized;
    } catch { /* The view remains usable when the browser cannot store a history entry. */ }
  }, [hosted, privateTabStorage]);

  useEffect(() => {
    if (!hydrated) return;
    const restore = (event: PopStateEvent) => {
      closingDetail.current = false;
      const previous = readSnapshot(navigationSnapshot.current);
      let storedEntry: Partial<NavigationEntry> | null | undefined;
      try {
        storedEntry = hosted
          ? JSON.parse(privateTabStorage.getItem(`navigation:${event.state?.ragChefNavigationRef}`) ?? "null")
          : event.state?.ragChefNavigation;
      } catch { /* A scoped history record can be unavailable even while the drawer is usable. */ }
      const currentDate = householdDate(session.household?.timezone);
      const restored = restoreNavigationEntry(storedEntry, previous, kitchenRef.current.state, catalogRecipes, currentDate);
      if (!restored) return;

      latestTraversal.current += 1;
      navigationSnapshot.current = JSON.stringify(restored.entry);
      if (navigationSnapshot.current !== JSON.stringify(storedEntry)) writeNavigation(restored.entry, true);
      onRestoreDetail(restored.detail);
      setRenderedTraversal(latestTraversal.current);
      if (!restored.drawerOnly) onRestoreSection(restored.entry, currentDate);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [
    hydrated, hosted, privateTabStorage, session.household?.timezone, catalogRecipes, kitchenRef,
    writeNavigation, onRestoreDetail, onRestoreSection,
  ]);

  useLayoutEffect(() => {
    // An effect from the previous view can run while Back or Forward restores the next one.
    if (!hydrated || renderedTraversal !== latestTraversal.current) return;
    // Keep the same key order as restoreNavigationEntry for serialized comparisons.
    const snapshot: NavigationEntry = {
      view, flow: chefFlow, useSoonId: activeUseSoonId, pantryFilter, pantryFocusId,
      ...(view === "pantry" ? { pantryIngredients: selectedIngredients, pantryLocation: pantryStorage } : {}),
      ...(view === "shop" || view === "plan" ? { week } : {}),
      ...(view === "shop" ? { shoppingDinner } : {}),
      ...(recipeDrawer ? { recipeDetail: recipeDrawer.reference } : {}),
    };
    const serialized = JSON.stringify(snapshot);
    if (serialized === navigationSnapshot.current) return;
    const previous = readSnapshot(navigationSnapshot.current);
    if (previous?.recipeDetail && !recipeDrawer && JSON.stringify({ ...previous, recipeDetail: undefined }) === serialized) {
      // Escape, Close, and actions opening another modal return to the entry below the drawer.
      backFromRecipeDetail();
      return;
    }
    // Picks and location choices update this Pantry entry; completed searches keep their own entries.
    const editingPantry = view === "pantry" && previous?.view === "pantry"
      && JSON.stringify({ ...previous, pantryIngredients: undefined, pantryLocation: undefined })
        === JSON.stringify({ ...snapshot, pantryIngredients: undefined, pantryLocation: undefined });
    const staleShoppingEntry = view === "shop" && previous?.view === "shop" && previous.shoppingDinner && !shoppingDinner
      && !shoppingMealFor(previous.shoppingDinner, week, kitchenRef.current.state.meals);
    const changingPlanWeek = view === "plan" && previous?.view === "plan" && previous.week !== week;
    const replace = !previous || Boolean(previous.recipeDetail) || Boolean(useSoonId && !activeUseSoonId)
      || editingPantry || staleShoppingEntry || changingPlanWeek;
    writeNavigation(snapshot, replace);
  }, [
    view, chefFlow, hydrated, renderedTraversal, activeUseSoonId, useSoonId, pantryFilter, pantryFocusId,
    selectedIngredients, pantryStorage, week, shoppingDinner, recipeDrawer, writeNavigation, backFromRecipeDetail, kitchenRef,
  ]);

  function closeRecipe() {
    // Keep the dialog open until Back reaches its opener, including for repeated Escape.
    if (readSnapshot(navigationSnapshot.current)?.recipeDetail) backFromRecipeDetail();
    else onRestoreDetail(null);
  }

  return { closeRecipe };
}
