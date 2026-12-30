"use client";

import { useCallback, useMemo, useState } from "react";
import { chefMealPreview } from "./chef-context";
import { evaluateDinnerCandidates, type DinnerCandidate } from "./dinner-candidates";
import type { DinnerAmountsPatch, KitchenCommandSender } from "./kitchen-commands";
import type { ChefFlow, InstantDinnerContext, OpenRecipeDetail } from "./kitchen-navigation";
import { createPlannedMeal, dinnerSelectionStatus } from "./kitchen-state";
import type { KitchenState, PlannedMeal } from "./kitchen-types";
import { constraintsForRecipeQuery } from "./recipe-query";
import type { Recipe, RecipeConstraints } from "./recipe-types";
import type { useRecipeCatalog } from "./use-recipe-catalog";

type PendingChoice = {
  date: string;
  recipe: Recipe;
  expectedId: string;
  preview?: DinnerCandidate;
  selectedKeys?: string[];
  instant?: InstantDinnerContext;
};

interface DinnerSelectionOptions {
  kitchen: { state: KitchenState; ready: boolean; command: KitchenCommandSender };
  catalog: ReturnType<typeof useRecipeCatalog>;
  constraints: RecipeConstraints;
  today: string;
  flow: ChefFlow;
  chefPortions: string;
  recipeDrawer: OpenRecipeDetail | null;
  recipeAllowed: (recipe: Recipe, date?: string) => boolean;
  instant?: InstantDinnerContext;
  instantCandidates: DinnerCandidate[] | null;
  pantry?: { keys: string[]; matches: DinnerCandidate[] };
  collection?: ReadonlyMap<string, DinnerCandidate>;
  onReplace: () => void;
  onSaved: (date: string, fromTemplate: boolean) => void;
}

export function instantConstraints(context: InstantDinnerContext, household: RecipeConstraints): RecipeConstraints {
  const refined = context.refinements.reduce((current, text) => constraintsForRecipeQuery(text, current), household);
  return context.failedPrompt ? constraintsForRecipeQuery(context.failedPrompt, refined) : refined;
}

function dinnerEstimateFingerprint(candidate: DinnerCandidate): string {
  return JSON.stringify([candidate.meal, candidate.readiness, candidate.reason, candidate.frozenCoverage]);
}

// Discovery needs the draft before it can produce the candidates for selection.
export function useDinnerPortions(command: KitchenCommandSender) {
  const [chefPortions, setChefPortions] = useState("");

  function patchDinner(date: string, expectedId: string, patch: DinnerAmountsPatch) {
    command({ type: "ChangeDinnerAmounts", date, expectedMealId: expectedId, patch });
  }

  function changePortions(value: string, meal?: PlannedMeal) {
    if (!meal) { setChefPortions(value); return; }
    const amount = Number(value);
    patchDinner(meal.date, meal.id, meal.baseServings ? { servings: amount } : { batches: amount });
  }

  return { chefPortions, setChefPortions, patchDinner, changePortions };
}

export function useDinnerSelection({
  kitchen, catalog, constraints, today, flow, chefPortions, recipeDrawer, recipeAllowed,
  instant, instantCandidates, pantry, collection, onReplace, onSaved,
}: DinnerSelectionOptions) {
  const { catalogState, catalogRecipes, metadataByRecipeId, contentHashesByRecipeId, matchingCatalogRecipe, contentHashForRecipe } = catalog;
  const [selectionNotice, setSelectionNotice] = useState("");
  const [pendingChoice, setPendingChoice] = useState<PendingChoice | null>(null);
  const cancelReplacement = useCallback(() => setPendingChoice(null), []);
  const chefMealDate = flow.kind === "discussion" ? flow.mealDate : null;
  const pinnedRecipe = flow.kind === "discussion" ? flow.recipe : null;
  const selectedRecipe = recipeDrawer?.recipe;
  const drawerInstant = recipeDrawer?.reference.instant;
  const drawerInstantCandidate = useMemo(() => {
    if (!drawerInstant || !selectedRecipe || catalogState !== "ready" || !kitchen.ready) return undefined;
    const current = matchingCatalogRecipe(selectedRecipe);
    if (!current) return undefined;
    return evaluateDinnerCandidates({ recipes: [current], kitchen: kitchen.state, today, date: drawerInstant.date,
      portions: drawerInstant.portions, metadata: metadataByRecipeId, constraints: instantConstraints(drawerInstant, constraints), contentHashesByRecipeId })[0];
  }, [drawerInstant, selectedRecipe, catalogState, matchingCatalogRecipe, kitchen.ready, kitchen.state, today, metadataByRecipeId, constraints, contentHashesByRecipeId]);

  function dinnerCandidateFor(recipe: Recipe): DinnerCandidate | undefined {
    if (drawerInstant && selectedRecipe === recipe) return drawerInstantCandidate;
    const candidate = instantCandidates ? instantCandidates.find(match => match.recipe.id === recipe.id)
      : pantry
      ? pantry.matches.find(match => match.recipe.id === recipe.id)
      : collection?.get(recipe.id);
    return candidate && JSON.stringify(candidate.recipe) === JSON.stringify(recipe) ? candidate : undefined;
  }

  const pendingCandidate = useMemo(() => {
    if (!pendingChoice?.preview || !kitchen.ready || catalogState !== "ready") return undefined;
    const recipe = catalogRecipes.find(recipe => recipe.id === pendingChoice.recipe.id);
    return recipe ? evaluateDinnerCandidates({ recipes: [recipe], kitchen: kitchen.state, today, date: pendingChoice.date,
      portions: pendingChoice.instant ? pendingChoice.instant.portions : chefPortions ? Number(chefPortions) : null, metadata: metadataByRecipeId,
      constraints: pendingChoice.instant ? instantConstraints(pendingChoice.instant, constraints) : constraints, contentHashesByRecipeId,
      selectedKeys: pendingChoice.selectedKeys,
    })[0] : undefined;
  }, [pendingChoice, catalogRecipes, catalogState, kitchen.ready, kitchen.state, today, chefPortions, metadataByRecipeId, constraints, contentHashesByRecipeId]);
  const pendingPreviewChanged = pendingChoice?.preview && pendingCandidate
    && dinnerEstimateFingerprint(pendingChoice.preview) !== dinnerEstimateFingerprint(pendingCandidate);

  function canOpenRecipe(recipe: Recipe) {
    setSelectionNotice("");
    if (!instant || dinnerCandidateFor(recipe)) return true;
    setSelectionNotice("This dinner changed. Review the refreshed choices and choose again.");
    return false;
  }

  function addRecipeToPlan(recipe: Recipe) {
    setSelectionNotice("");
    const instantSelection = recipeDrawer?.recipe === recipe ? recipeDrawer.reference.instant : instant;
    const chosenDate = instantSelection?.date ?? flow.date ?? today;
    const current = kitchen.state.meals[chosenDate];
    if (current?.locked || current?.status === "cooked") {
      setSelectionNotice("This dinner is locked or cooked. Choose another day or unlock it in Plan."); return;
    }
    const candidate = dinnerCandidateFor(recipe);
    if ((pantry || collection || instantSelection) && !candidate) {
      setSelectionNotice("This dinner or its ingredients changed. Review the refreshed choices and choose again."); return;
    }
    if (current) {
      onReplace();
      setPendingChoice({ date: chosenDate, recipe, expectedId: current.id,
        ...(candidate ? { preview: candidate } : {}),
        ...(instantSelection ? { instant: instantSelection } : {}),
        ...(pantry ? { selectedKeys: [...pantry.keys] } : {}),
      });
    } else chooseMeal(chosenDate, recipe, candidate?.meal, null);
  }

  function chooseMeal(date: string, recipe: Recipe, template?: PlannedMeal, expectedId: string | null = null): boolean {
    if (dinnerSelectionStatus(kitchen.state.meals, date, expectedId) !== "available" || !recipeAllowed(recipe, date)) {
      setSelectionNotice("This dinner or your exclusions changed. Choose again; the saved dinner is unchanged."); return false;
    }
    const portions = Number(chefPortions);
    const validPortions = Number.isInteger(portions) && portions > 0 && portions <= 100;
    const current = chefMealDate === date && pinnedRecipe?.id === recipe.id && kitchen.state.meals[date]?.recipeId === recipe.id ? kitchen.state.meals[date] : undefined;
    const contentHash = contentHashForRecipe(recipe);
    const fresh = createPlannedMeal(date, recipe, true, { amounts: kitchen.state.personalRecipeAmounts?.[recipe.id], contentHash });
    const chosenTemplate = template ?? (current || validPortions ? chefMealPreview(current ?? fresh, { purpose: "planning", targetDate: date, ...(validPortions ? { servings: portions } : {}) }) : undefined);
    const meal = chosenTemplate ? { ...structuredClone(chosenTemplate), id: fresh.id, date } : fresh;
    if (!kitchen.command({ type: "PlaceDinner", meal, expectedMealId: expectedId, today })) {
      setSelectionNotice("Dinner was not saved. Your choices are kept. Resolve pending kitchen changes and try again.");
      return false;
    }
    cancelReplacement();
    setSelectionNotice("");
    onSaved(date, Boolean(template));
    return true;
  }

  const replacement = pendingChoice && {
    date: pendingChoice.date, expectedId: pendingChoice.expectedId,
    title: pendingCandidate?.recipe.title ?? pendingChoice.recipe.title,
    candidate: pendingCandidate, previewChanged: pendingPreviewChanged,
    unavailable: Boolean(pendingChoice.preview && !pendingCandidate),
    notice: selectionNotice, close: cancelReplacement,
    confirm: () => chooseMeal(pendingChoice.date, pendingCandidate?.recipe ?? pendingChoice.recipe, pendingCandidate?.meal, pendingChoice.expectedId),
  };

  return {
    selectionNotice, clearSelectionNotice: () => setSelectionNotice(""), cancelReplacement,
    replacement, chooseMeal, addRecipeToPlan, dinnerCandidateFor, canOpenRecipe,
    drawerUnavailable: Boolean(drawerInstant && !drawerInstantCandidate),
  };
}
