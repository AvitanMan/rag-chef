"use client";

import { useCallback, useEffect, useState } from "react";
import { useAppSession } from "./app-session";
import type { Recipe, RecipeMetadataMap } from "./recipe-types";

interface RecipeCatalog {
  recipes: Recipe[];
  metadataByRecipeId: RecipeMetadataMap;
  contentHashesByRecipeId: Record<string, string>;
}

export function useRecipeCatalog(enabled: boolean) {
  const { fetch: kitchenFetch } = useAppSession();
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");
  const [catalog, setCatalog] = useState<RecipeCatalog>({
    recipes: [], metadataByRecipeId: {}, contentHashesByRecipeId: {},
  });
  const { recipes: catalogRecipes, metadataByRecipeId, contentHashesByRecipeId } = catalog;

  const loadPlanningCatalog = useCallback(async () => {
    setCatalogState("loading");
    try {
      const response = await kitchenFetch("/api/recipes/catalog", { cache: "no-store" });
      if (!response.ok) throw new Error("Catalog unavailable");
      const data = await response.json() as Partial<RecipeCatalog>;
      if (!Array.isArray(data.recipes)) throw new Error("Invalid catalog");
      setCatalog({
        recipes: data.recipes,
        metadataByRecipeId: data.metadataByRecipeId ?? {},
        contentHashesByRecipeId: data.contentHashesByRecipeId ?? {},
      });
      setCatalogState("ready");
    } catch {
      setCatalogState("error");
    }
  }, [kitchenFetch]);

  useEffect(() => {
    if (!enabled) return;
    const id = window.setTimeout(() => void loadPlanningCatalog(), 0);
    return () => window.clearTimeout(id);
  }, [enabled, loadPlanningCatalog]);

  function mergeChefMetadata(updates: RecipeMetadataMap) {
    setCatalog(current => ({
      ...current,
      metadataByRecipeId: { ...current.metadataByRecipeId, ...updates },
    }));
  }

  // A saved dinner can share an ID with a newer revision of its recipe.
  const matchingCatalogRecipe = useCallback((recipe: Recipe) => {
    const current = catalogRecipes.find(item => item.id === recipe.id);
    return current && (current === recipe || JSON.stringify(current) === JSON.stringify(recipe)) ? current : undefined;
  }, [catalogRecipes]);

  return {
    catalogState, catalogRecipes, metadataByRecipeId, contentHashesByRecipeId,
    loadPlanningCatalog, mergeChefMetadata, matchingCatalogRecipe,
    metadataForRecipe: (recipe: Recipe) => matchingCatalogRecipe(recipe) ? metadataByRecipeId[recipe.id] : undefined,
    contentHashForRecipe: (recipe: Recipe) => matchingCatalogRecipe(recipe) ? contentHashesByRecipeId[recipe.id] : undefined,
  };
}
