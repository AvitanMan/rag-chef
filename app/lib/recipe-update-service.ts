import { catalogReadService } from "./catalog-read-service";
import { validateHouseholdContext, type HouseholdContext } from "./household";
import { commitKitchenCommand, findKitchenCommand, getPlanningCatalogRevision, KitchenReviewStaleError } from "./kitchen-command-store";
import { kitchenCommandHash } from "./kitchen-command-validation";
import { KitchenConflictError, kitchenService, type KitchenCommandResult } from "./kitchen-service";
import { createPlannedMeal, weekStart } from "./kitchen-state";
import { DEFAULT_COOKING_PROFILE, type KitchenDocument, type KitchenState } from "./kitchen-types";
import { KitchenValidationError, validateKitchenWrite } from "./kitchen-validation";
import { dayExpiresAt, planningTimezone } from "./planning-day";
import { householdDate } from "./private-storage";
import { shoppingListDelta } from "./quantities";
import { compareRecipeVersions } from "./recipe-comparison";
import { evaluateRecipeConstraints, normalizeConstraints } from "./recipe-constraints";
import type { RecipeUpdateApplyRequest, RecipeUpdatePreviewRequest, RecipeUpdatePreviewResponse, RecipeUpdateReview } from "./recipe-update-contract";
import { mealsForShoppingWeek, placeDinnersInWeek } from "./shopping-purchases";

interface PreparedUpdate {
  preview: RecipeUpdatePreviewResponse;
  update?: { current: KitchenDocument; state: KitchenState; review: RecipeUpdateReview };
}

async function prepare(input: RecipeUpdatePreviewRequest, context: HouseholdContext, reviewedCatalogRevision?: number): Promise<PreparedUpdate> {
  const { date, expectedMealId, expectedRevision } = input;
  const current = await kitchenService.read(context);
  const state = current.state;
  const saved = state?.meals[date];
  if (current.revision !== expectedRevision || !state || saved?.id !== expectedMealId) throw new KitchenConflictError(current);
  if (!saved.recipe) return { preview: { status: "unavailable" } };

  // Only the saved dinner identifies the recipe. Catalog enforces source scope,
  // display, indexing and cache permissions within its current planning window.
  const catalogRevision = await getPlanningCatalogRevision();
  if (reviewedCatalogRevision !== undefined && reviewedCatalogRevision !== catalogRevision) throw new KitchenReviewStaleError();
  const [source] = await catalogReadService.list(1000, { forKitchen: true, recipeId: saved.recipeId });
  if (catalogRevision !== await getPlanningCatalogRevision()) throw new KitchenReviewStaleError();
  await validateHouseholdContext(context);
  if (!source || source.recipe.id !== saved.recipeId || !source.recipe.source?.name || !source.recipe.sourceUrl) {
    return { preview: { status: "unavailable" } };
  }
  const comparison = compareRecipeVersions(saved.recipe, source.recipe, true);
  if (!comparison) return { preview: { status: "unchanged" } };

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
  const blocked = (reason: string) => ({ preview: { ...preview, review: null, blocked: reason } });
  if (saved.status === "cooked") return blocked("This dinner has already been cooked.");
  if (saved.locked) return blocked("Unlock this dinner before replacing its recipe.");
  const profile = normalizeConstraints(state.cookingProfile ?? DEFAULT_COOKING_PROFILE);
  if (!evaluateRecipeConstraints(source.recipe, source.metadata, profile).eligible) {
    return blocked("The updated recipe conflicts with your cooking profile.");
  }
  try {
    validateKitchenWrite({ revision: expectedRevision, state: next });
  } catch (error) {
    if (!(error instanceof KitchenValidationError)) throw error;
    return blocked("The updated recipe cannot be saved in this kitchen.");
  }
  const digest = await kitchenCommandHash({ options, preview, saved, sourceId: source.sourceId, version: source.version,
    contentHash: source.contentHash, householdId: context.householdId, actorId: context.userId });
  const review = { ...options, digest };
  return { preview: { ...preview, review }, update: { current, state: next, review } };
}

export async function previewRecipeUpdate(input: RecipeUpdatePreviewRequest, context: HouseholdContext): Promise<RecipeUpdatePreviewResponse> {
  return (await prepare(input, context)).preview;
}

export async function applyRecipeUpdate(input: RecipeUpdateApplyRequest, context: HouseholdContext): Promise<KitchenCommandResult> {
  const { commandId, review } = input;
  const requestHash = await kitchenCommandHash({ type: "ApplyRecipeUpdate", commandId, review });
  const existing = await findKitchenCommand(commandId, requestHash, context);
  if (existing) return existing;
  try {
    // Rebuild from the approved source and live kitchen. The client never sends
    // a replacement meal, shopping quantities or permission to bypass a lock.
    const { update } = await prepare(review, context, review.catalogRevision);
    if (!update || update.review.digest !== review.digest || update.review.today !== review.today || update.review.timezone !== review.timezone) {
      throw new KitchenReviewStaleError();
    }
    return await commitKitchenCommand({
      current: update.current, state: update.state, commandId, requestHash, applied: true,
      reviewedPlan: { catalogRevision: review.catalogRevision, expiresAt: dayExpiresAt(review.today, review.timezone) },
    }, context);
  } catch (error) {
    // Another tab may have completed this confirmation during revalidation.
    if (error instanceof KitchenConflictError || error instanceof KitchenReviewStaleError) {
      const concurrent = await findKitchenCommand(commandId, requestHash, context);
      if (concurrent) return concurrent;
    }
    throw error;
  }
}
