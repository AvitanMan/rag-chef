import { chefMealHash, chefRecipeHash, cookingMethodStep, cookingSourceStep } from "./chef-context";
import type { ChefApiResponse, ChefDinnerContext, ChefRequest, ChefStructuredAnswer } from "./chef-schema";
import type { CookingSession } from "./cooking-session";
import { availablePantryNames } from "./kitchen-stock";
import type { CookingProfile, KitchenState } from "./kitchen-types";
import type { Recipe } from "./recipe-types";
import type { AISettings } from "./use-chef-connection";

export const DEFAULT_CHEF_PROMPT = "What can I cook with what I have?";
type CookingScope = { sessionKey: string; stepEvidenceId?: string };
export type ChefTurn = { query: string; answer: string; cookingScope?: CookingScope };

export type ChefResponse = ChefStructuredAnswer & Pick<ChefApiResponse, "recipes" | "generation"> &
  Partial<Pick<ChefApiResponse,
    "answerKind" | "planningFacts" | "cookingTechniques" | "cookingInstruction" | "cookingTip" |
    "verification" | "evidenceRetrieval" | "resolvedContext" | "readinessByRecipeId" |
    "selectedEvidenceByRecipeId" | "retrieval" | "metadataByRecipeId" | "outcome"
  >> & { requestQuery?: string; checkingTip?: boolean };

// The server normalizes the saved cooking profile and supplies its own candidates.
type ChefRequestBody = Omit<ChefRequest, "candidates" | "profile"> & { profile: CookingProfile };

export interface ChefRequestContext {
  settings: AISettings;
  today: string;
  catalogRecipes: Recipe[];
  cookingSession?: Pick<CookingSession, "id" | "method" | "recipe" | "step"> | null;
  pinnedRecipe: Recipe | null;
  chefMealDate: string | null;
  selectionDate: string | null;
  chefPortions: string;
}

interface ChefRequestInput extends ChefRequestContext {
  query: string;
  pantry: KitchenState["pantry"];
  profile: CookingProfile;
  kitchenRevision: number;
  meals: KitchenState["meals"];
  chefResult: Pick<ChefResponse, "recipes" | "recommendations"> | null;
  chefTurns: ChefTurn[];
  refinements: string[];
  override?: ChefDinnerContext;
}

// Cooking follows the recipe and meal captured at the start of the session.
export async function buildCookingContext(
  { recipe, instructions, step, plannedMeal }: CookingSession,
  question: string,
  today: string,
): Promise<ChefDinnerContext> {
  const sourceStep = cookingSourceStep(recipe, instructions, step);
  const methodStep = cookingMethodStep(recipe, instructions, step, sourceStep, question);
  const [recipeHash, mealHash] = await Promise.all([chefRecipeHash(recipe), plannedMeal && chefMealHash(plannedMeal)]);
  return {
    purpose: "cooking", recipeId: recipe.id, recipeHash,
    ...(mealHash ? { mealHash } : {}),
    ...(sourceStep ? { stepEvidenceId: sourceStep } : {}),
    ...(methodStep ? { methodStep } : {}),
    ...(plannedMeal ? { mealDate: plannedMeal.date, mealId: plannedMeal.id, targetDate: plannedMeal.date } : { targetDate: today }),
  };
}

export async function buildChefRequest({
  query, pantry, profile, settings, today, kitchenRevision, meals, catalogRecipes, cookingSession,
  pinnedRecipe, chefMealDate, selectionDate, chefPortions, chefResult, chefTurns, refinements, override,
}: ChefRequestInput) {
  const uniquePrevious = !pinnedRecipe && chefResult?.recommendations.length === 1 && /\b(it|that one|this recipe)\b/i.test(query)
    ? chefResult.recipes.find(recipe => recipe.id === chefResult.recommendations[0].recipeId) : null;
  const target = override?.recipeId
    ? catalogRecipes.find(recipe => recipe.id === override.recipeId) ?? cookingSession?.recipe
    : pinnedRecipe ?? uniquePrevious;
  const mealDate = override ? override.mealDate : chefMealDate;
  const saved = mealDate ? meals[mealDate] : undefined;
  const context: ChefDinnerContext = {
    kitchenRevision, today,
    ...(target ? { recipeId: target.id, recipeHash: override?.recipeHash ?? await chefRecipeHash(target) } : {}),
    ...(saved ? { mealDate: saved.date, mealId: saved.id, mealHash: override?.mealHash ?? await chefMealHash(saved) } : {}),
    ...(override ?? {
      purpose: "planning",
      targetDate: selectionDate ?? saved?.date ?? today,
      ...(chefPortions ? { servings: Number(chefPortions) } : {}),
      ...(chefResult ? {
        previousRecipeIds: chefResult.recipes
          .filter(recipe => chefResult.recommendations.some(item => item.recipeId === recipe.id))
          .slice(0, 3).map(recipe => recipe.id),
      } : {}),
    }),
  };
  // A reservation can carry into the next step, but not a different cooking session.
  // Match on the local session key and keep the original step for clarifying questions.
  const cookingScope = context.purpose === "cooking"
    ? {
      sessionKey: JSON.stringify([cookingSession?.id, cookingSession?.method, context.recipeId, context.recipeHash, context.mealId, context.mealHash]),
      stepEvidenceId: context.methodStep?.evidenceId ?? context.stepEvidenceId,
    }
    : undefined;
  const continuingDiscussion = (!override || (target?.id === pinnedRecipe?.id && (mealDate ?? null) === chefMealDate))
    && chefTurns.every(turn => turn.cookingScope?.sessionKey === cookingScope?.sessionKey);
  const history = continuingDiscussion ? chefTurns.flatMap(turn => [
    { role: "user" as const, content: turn.query },
    { role: "assistant" as const, content: turn.answer,
      ...(turn.cookingScope?.stepEvidenceId && turn.answer.trimEnd().endsWith("?")
        ? { stepEvidenceId: turn.cookingScope.stepEvidenceId } : {}) },
  ]).slice(-6) : [];
  const body: ChefRequestBody = {
    query,
    pantry: pantry.filter(item => availablePantryNames([item], today).length > 0)
      .map(item => ({ name: item.name, quantity: item.measure || undefined })),
    profile,
    context,
    history,
    refinements: context.recipeId || override?.purpose === "cooking" ? [] : refinements,
    provider: settings.provider,
    model: settings.provider === "ollama" ? settings.ollamaModel : settings.openaiModel,
  };
  return { body, continuingDiscussion, cookingScope };
}
