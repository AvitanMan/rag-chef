import { catalogReadService } from "./catalog-read-service";
import { validateHouseholdContext, type HouseholdContext } from "./household";
import { getPlanningCatalogRevision, KitchenReviewStaleError } from "./kitchen-command-store";
import { kitchenCommandHash } from "./kitchen-command-validation";
import { KitchenConflictError, kitchenService } from "./kitchen-service";
import { createPlannedMeal, weekStart } from "./kitchen-state";
import { DEFAULT_COOKING_PROFILE } from "./kitchen-types";
import { KitchenValidationError, validateKitchenWrite } from "./kitchen-validation";
import { planningTimezone } from "./planning-day";
import { householdDate } from "./private-storage";
import { shoppingListDelta } from "./quantities";
import { compareRecipeVersions } from "./recipe-comparison";
import { evaluateRecipeConstraints, normalizeConstraints } from "./recipe-constraints";
import type { RecipeUpdatePreviewRequest, RecipeUpdatePreviewResponse } from "./recipe-update-contract";
import { mealsForShoppingWeek, placeDinnersInWeek } from "./shopping-purchases";

export async function previewRecipeUpdate(input: RecipeUpdatePreviewRequest, context: HouseholdContext): Promise<RecipeUpdatePreviewResponse> {
  const { date, expectedMealId, expectedRevision } = input;
  const current = await kitchenService.read(context);
  const state = current.state;
  const saved = state?.meals[date];
  if (current.revision !== expectedRevision || !state || saved?.id !== expectedMealId) throw new KitchenConflictError(current);
  if (!saved.recipe) return { status: "unavailable" };

  // Only the saved dinner identifies the recipe. Catalog enforces source scope,
  // display, indexing and cache permissions within its current planning window.
  const catalogRevision = await getPlanningCatalogRevision();
  const [source] = await catalogReadService.list(1000, { forKitchen: true, recipeId: saved.recipeId });
  if (catalogRevision !== await getPlanningCatalogRevision()) throw new KitchenReviewStaleError();
  await validateHouseholdContext(context);
  if (!source || source.recipe.id !== saved.recipeId || !source.recipe.source?.name || !source.recipe.sourceUrl) {
    return { status: "unavailable" };
  }
  const comparison = compareRecipeVersions(saved.recipe, source.recipe, true);
  if (!comparison) return { status: "unchanged" };

  const timezone = planningTimezone(input, context);
  const today = householdDate(timezone);
  const options = { date, expectedMealId, expectedRevision, timezone, today, catalogRevision };
  // A fresh dinner ID also keeps a cooking session for the old meal distinct.
  // Only compatible portion counts carry over. Rebuild every planning line
  // from the approved source without overlaying personal or dinner amounts.
  const replacement = createPlannedMeal(date, source.recipe, true, { id: `update-${await kitchenCommandHash(options)}` });
  if (saved.servings !== null && replacement.servings !== null) replacement.servings = saved.servings;
  if (saved.servings === null && replacement.servings === null) replacement.batches = saved.batches;

  const week = weekStart(date);
  const next = placeDinnersInWeek(state, [replacement], week, today);
  const shoppingDelta = shoppingListDelta(mealsForShoppingWeek(state.meals, week), mealsForShoppingWeek(next.meals, week), state.pantry, today);
  const preview = { status: "changed" as const, comparison, replacement, shoppingDelta };
  if (saved.status === "cooked") return { ...preview, review: null, blocked: "This dinner has already been cooked." };
  if (saved.locked) return { ...preview, review: null, blocked: "Unlock this dinner before replacing its recipe." };
  const profile = normalizeConstraints(state.cookingProfile ?? DEFAULT_COOKING_PROFILE);
  if (!evaluateRecipeConstraints(source.recipe, source.metadata, profile).eligible) {
    return { ...preview, review: null, blocked: "The updated recipe conflicts with your cooking profile." };
  }
  try {
    validateKitchenWrite({ revision: expectedRevision, state: next });
  } catch (error) {
    if (!(error instanceof KitchenValidationError)) throw error;
    return { ...preview, review: null, blocked: "The updated recipe cannot be saved in this kitchen." };
  }
  const digest = await kitchenCommandHash({ options, preview, saved, sourceId: source.sourceId, version: source.version,
    contentHash: source.contentHash, householdId: context.householdId, actorId: context.userId });
  return { ...preview, review: { ...options, digest } };
}
