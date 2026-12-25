"use client";

import { useMemo, useState } from "react";
import { evaluateDinnerCandidates, isDinnerFullyCovered } from "./dinner-candidates";
import { isEverydayRecipe, missingEverydayRecipeCount } from "./everyday-collection";
import type { KitchenState, PantryStock } from "./kitchen-types";
import { browseRecipes, filterRecipesBySearch, normalizeRecipeSearch, RECIPE_PAGE_SIZE } from "./recipe-browser";
import { evaluateRecipeConstraints } from "./recipe-constraints";
import type { Recipe, RecipeConstraints, RecipeMetadata, RecipeMetadataMap } from "./recipe-types";

interface RecipeBrowserOptions {
  active: boolean;
  catalogRecipes: Recipe[];
  metadataByRecipeId: RecipeMetadataMap;
  contentHashesByRecipeId: Record<string, string>;
  constraints: RecipeConstraints;
  kitchen: KitchenState;
  eligibleStock: PantryStock[];
  today: string;
  dinnerDate: string;
  portions: number | null;
}

type RecipeCollection = "all" | "everyday" | "favorites" | "recent";

interface RecipeFilters {
  collection: RecipeCollection;
  query: string;
  coreDinnersOnly: boolean;
  pantryCoveredOnly: boolean;
  maxMinutes: string;
}

const defaultFilters: RecipeFilters = {
  collection: "all", query: "", coreDinnersOnly: false, pantryCoveredOnly: false, maxMinutes: "",
};

function verifiedMinutes(metadata: RecipeMetadata | undefined) {
  if (metadata?.totalMinutes == null) return null;
  return metadata.provenance.totalMinutes?.basis === "source" ? metadata.totalMinutes : null;
}

export type RecipeBrowser = ReturnType<typeof useRecipeBrowser>["browser"];

// Keep filters and pagination across tabs, but only evaluate dinners while Recipes is active.
export function useRecipeBrowser({
  active, catalogRecipes, metadataByRecipeId, contentHashesByRecipeId, constraints,
  kitchen, eligibleStock, today, dinnerDate, portions,
}: RecipeBrowserOptions) {
  const [filters, setFilters] = useState(defaultFilters);
  const [limit, setLimit] = useState(RECIPE_PAGE_SIZE);
  const { collection, query, coreDinnersOnly, pantryCoveredOnly, maxMinutes } = filters;
  const familiarCollection = collection === "favorites" || collection === "recent";
  const measuredCollection = active && collection !== "all";

  function updateFilters(changes: Partial<RecipeFilters>) {
    setFilters(current => ({ ...current, ...changes }));
    setLimit(RECIPE_PAGE_SIZE);
  }

  function selectCollection(collection: RecipeCollection) {
    if (collection === "all" || collection === "everyday") updateFilters({ collection, pantryCoveredOnly: false });
    else updateFilters({ collection });
  }

  const browseCatalog = useMemo(() => active ? catalogRecipes.filter(recipe =>
    evaluateRecipeConstraints(recipe, metadataByRecipeId[recipe.id], constraints).eligible) : [],
  [active, catalogRecipes, constraints, metadataByRecipeId]);
  const recentOrder = useMemo(() => {
    const order = new Map<string, number>();
    if (!active || collection !== "recent") return order;
    const cooked = Object.values(kitchen.meals).filter(meal => meal.status === "cooked")
      .sort((a, b) => (b.completion?.at ?? b.date).localeCompare(a.completion?.at ?? a.date) || b.date.localeCompare(a.date));
    for (const meal of cooked) {
      if (!order.has(meal.recipeId)) order.set(meal.recipeId, order.size);
    }
    return order;
  }, [active, collection, kitchen.meals]);
  const collectionCatalog = useMemo(() => {
    if (collection === "everyday") return browseCatalog.filter(isEverydayRecipe);
    if (collection === "favorites") return browseCatalog.filter(recipe => kitchen.favoriteRecipeIds?.includes(recipe.id));
    if (collection === "recent") return browseCatalog.filter(recipe => recentOrder.has(recipe.id));
    return browseCatalog;
  }, [browseCatalog, collection, kitchen.favoriteRecipeIds, recentOrder]);
  const collectionSearch = useMemo(() => {
    if (!active) return [];
    if (measuredCollection) return filterRecipesBySearch(collectionCatalog, query);
    return browseRecipes(collectionCatalog, query, eligibleStock);
  }, [active, collectionCatalog, query, measuredCollection, eligibleStock]);
  const collectionCandidates = useMemo(() => measuredCollection
    ? evaluateDinnerCandidates({ recipes: collectionSearch, kitchen, today, date: dinnerDate,
      portions, metadata: metadataByRecipeId, constraints, contentHashesByRecipeId }) : [],
  [measuredCollection, collectionSearch, kitchen, today, dinnerDate, portions, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  // Keep the drawer's candidate available even when display filters hide its card.
  const collectionCandidatesById = useMemo(() => new Map(collectionCandidates.map(candidate => [candidate.recipe.id, candidate])), [collectionCandidates]);
  const rankedRecipes = useMemo(() => {
    if (!measuredCollection) return collectionSearch;
    const ranked = collectionCandidates.map(candidate => candidate.recipe);
    if (collection === "recent") return ranked.sort((a, b) => recentOrder.get(a.id)! - recentOrder.get(b.id)!);
    // A stable sort promotes exact title matches while keeping the measured dinner ranking.
    const normalized = normalizeRecipeSearch(query);
    if (normalized) ranked.sort((a, b) => Number(normalizeRecipeSearch(b.title) === normalized) - Number(normalizeRecipeSearch(a.title) === normalized));
    return ranked;
  }, [measuredCollection, collectionSearch, collectionCandidates, collection, recentOrder, query]);

  const pantryFilterActive = familiarCollection && pantryCoveredOnly;
  const pantryMatches = useMemo(() => !pantryFilterActive ? rankedRecipes : rankedRecipes.filter(recipe => {
    const candidate = collectionCandidatesById.get(recipe.id);
    return candidate && isDinnerFullyCovered(candidate.readiness);
  }), [rankedRecipes, pantryFilterActive, collectionCandidatesById]);
  const matchesBeforeTimeLimit = useMemo(() => pantryMatches
    .filter(recipe => !coreDinnersOnly || metadataByRecipeId[recipe.id]?.coreDinner), [pantryMatches, coreDinnersOnly, metadataByRecipeId]);
  const verifiedTimeRecipes = useMemo(() => matchesBeforeTimeLimit.filter(recipe =>
    verifiedMinutes(metadataByRecipeId[recipe.id]) != null), [matchesBeforeTimeLimit, metadataByRecipeId]);
  const timeLimit = Number(maxMinutes) > 0 ? Number(maxMinutes) : null;
  function matchesTimeLimit(recipe: Recipe) {
    if (timeLimit === null) return true;
    const minutes = verifiedMinutes(metadataByRecipeId[recipe.id]);
    return minutes != null && minutes <= timeLimit;
  }
  // Each filter's count includes the other filters, before pagination.
  const reviewedDinnerCount = pantryMatches.filter(recipe => metadataByRecipeId[recipe.id]?.coreDinner && matchesTimeLimit(recipe)).length;
  const results = timeLimit === null ? matchesBeforeTimeLimit : verifiedTimeRecipes.filter(matchesTimeLimit);
  const pantryHidesMatches = pantryFilterActive && !results.length && rankedRecipes.some(recipe =>
    (!coreDinnersOnly || metadataByRecipeId[recipe.id]?.coreDinner) && matchesTimeLimit(recipe));
  const timeHidesMatches = timeLimit !== null && matchesBeforeTimeLimit.length > 0 && results.length === 0;
  const emptyTitle = pantryHidesMatches ? "No dinners fully covered by your pantry." : timeHidesMatches
    ? verifiedTimeRecipes.length ? "Verified total times exceed your limit." : "Total cooking times are unknown."
    : collection === "favorites" ? "No favorites match." : collection === "recent" ? "No previously cooked dinners match." : "No recipes match.";
  const emptyMessage = pantryHidesMatches
    ? "Other matching dinners need ingredients or have amounts to check."
    : timeHidesMatches
    ? verifiedTimeRecipes.length
      ? "The recipes with verified times take longer than your limit. Recipes with unknown times are also hidden. Raise or clear the time limit to see more choices."
      : "None of these matching recipes has a source-backed total cooking time. Clear the time limit to browse them; their duration still needs checking."
    : collection === "favorites" && !kitchen.favoriteRecipeIds?.length ? "Save a favorite from a cooked dinner, a recipe card, or recipe details to find it here."
    : collection === "recent" && !recentOrder.size ? "Dinners you mark cooked will appear here, most recent first."
    : browseCatalog.length === 0 ? "Your saved exclusions hide the available recipes." : "Try fewer words or a different ingredient.";

  const browser = {
    ...filters, limit, results, familiarCollection, pantryFilterActive, timeLimit,
    collectionCount: collectionCatalog.length, reviewedDinnerCount,
    verifiedTimeCount: verifiedTimeRecipes.length, countBeforeTimeLimit: matchesBeforeTimeLimit.length,
    catalogEmpty: catalogRecipes.length === 0, hiddenCount: catalogRecipes.length - browseCatalog.length,
    missingEverydayCount: active && collection === "everyday" ? missingEverydayRecipeCount(catalogRecipes) : 0,
    pantryHidesMatches, emptyTitle, emptyMessage,
    selectCollection,
    changeQuery: (query: string) => updateFilters({ query }),
    changeReviewedOnly: (coreDinnersOnly: boolean) => updateFilters({ coreDinnersOnly }),
    changePantryCoveredOnly: (pantryCoveredOnly: boolean) => updateFilters({ pantryCoveredOnly }),
    changeMaxMinutes: (maxMinutes: string) => updateFilters({ maxMinutes }),
    showMore: () => setLimit(limit => limit + RECIPE_PAGE_SIZE),
  };

  return { browser, measuredCollection, collectionCandidatesById, resetRecipeBrowser: () => updateFilters(defaultFilters) };
}
