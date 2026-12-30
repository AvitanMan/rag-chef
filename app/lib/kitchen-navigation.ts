import { MAX_CHEF_REFINEMENT_LENGTH } from "./chef-schema";
import { weekStart } from "./kitchen-state";
import type { KitchenState } from "./kitchen-types";
import { normalizePantryLocation, type PantryLocationFilter } from "./pantry-location";
import type { Recipe } from "./recipe-types";
import { pantryDateGroups, type PantryFilter } from "./use-soon";

export type View = "chef" | "recipes" | "pantry" | "plan" | "shop" | "settings";

export type ShoppingDinner = {
  date: string; mealId: string; scope: "dinner" | "week";
  receipt?: { date: string; mealId: string; completionId: string };
};

export function receiptMealFor(origin: ShoppingDinner | null, meals: KitchenState["meals"]) {
  const receipt = origin?.receipt;
  if (!receipt?.completionId) return;
  const meal = meals[receipt.date];
  if (meal?.status === "cooked" && meal.id === receipt.mealId && meal.completion?.id === receipt.completionId) return meal;
}

export function shoppingMealFor(origin: ShoppingDinner | null | undefined, week: string, meals: KitchenState["meals"]) {
  if (!origin || typeof origin.date !== "string" || (origin.scope !== "week" && origin.scope !== "dinner")) return;
  const meal = meals[origin.date];
  if (meal?.status === "planned" && meal.id === origin.mealId && weekStart(meal.date) === week) return meal;
}

type FlowBase = { date: string | null; origin: "plan" | "recipes" | "pantry" | null };
export type ChefFlow = FlowBase & ({ kind: "discovery" | "dinner" } | { kind: "pantry"; ingredients: string[] } | { kind: "discussion"; recipe: Recipe; mealDate: string | null });

export type InstantDinnerContext = { date: string; portions: number | null; refinements: string[]; failedPrompt?: string };
type RecipeDetail = { recipeId: string; meal?: { date: string; id: string }; instant?: InstantDinnerContext };
export type OpenRecipeDetail = { recipe: Recipe; reference: RecipeDetail };

export interface NavigationSection {
  view: View;
  flow: ChefFlow;
  useSoonId: string | null;
  pantryFilter: PantryFilter;
  pantryFocusId: string | null;
  pantryIngredients?: string[];
  pantryLocation?: PantryLocationFilter;
  week?: string;
  shoppingDinner?: ShoppingDinner | null;
}

export type NavigationEntry = NavigationSection & { recipeDetail?: RecipeDetail };
type SavedNavigationEntry = Pick<NavigationEntry, "view" | "flow"> & Partial<NavigationEntry>;

function isNavigationEntry(entry: Partial<NavigationEntry> | null | undefined): entry is SavedNavigationEntry {
  const validPicks = (picks: unknown) => Array.isArray(picks) && picks.length <= 500
    && picks.every(key => typeof key === "string" && key.length <= 200);
  return Boolean(entry?.view && ["chef", "recipes", "pantry", "plan", "shop", "settings"].includes(entry.view)
    && entry.flow && ["dinner", "discovery", "discussion", "pantry"].includes(entry.flow.kind)
    && (entry.flow.kind !== "pantry" || validPicks(entry.flow.ingredients))
    && (entry.pantryIngredients === undefined || validPicks(entry.pantryIngredients)));
}

function restoreRecipeDetail(reference: RecipeDetail | undefined, recipes: Recipe[], meals: KitchenState["meals"]): OpenRecipeDetail | null {
  if (!reference || typeof reference.recipeId !== "string") return null;
  const { meal, instant } = reference;
  if (meal !== undefined) {
    const current = meal && meals[meal.date];
    return current?.id === meal?.id && current?.recipe?.id === reference.recipeId
      ? { recipe: current.recipe, reference: { recipeId: reference.recipeId, meal: { date: current.date, id: current.id } } } : null;
  }
  if (instant !== undefined && (!instant || typeof instant.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(instant.date)
    || !(instant.portions === null || Number.isInteger(instant.portions) && instant.portions >= 1 && instant.portions <= 100)
    || !Array.isArray(instant.refinements) || instant.refinements.length > 6
    || !instant.refinements.every(text => typeof text === "string" && text.length <= MAX_CHEF_REFINEMENT_LENGTH)
    || instant.failedPrompt !== undefined && typeof instant.failedPrompt !== "string")) return null;
  const recipe = recipes.find(item => item.id === reference.recipeId);
  return recipe ? { recipe, reference: { recipeId: recipe.id, ...(instant ? { instant } : {}) } } : null;
}

export function restoreNavigationEntry(
  storedEntry: Partial<NavigationEntry> | null | undefined,
  previous: NavigationEntry | null,
  { pantry, meals }: Pick<KitchenState, "pantry" | "meals">,
  catalogRecipes: Recipe[],
  currentDate: string,
) {
  let saved: SavedNavigationEntry;
  if (isNavigationEntry(storedEntry)) {
    saved = storedEntry;
  } else {
    if (!previous?.recipeDetail) return null;
    // The drawer already holds its underlying section from this signed-in kitchen.
    saved = { ...previous, recipeDetail: undefined };
  }

  const restoredWeek = typeof saved.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(saved.week) && weekStart(saved.week) === saved.week
    ? saved.week : weekStart(currentDate);
  const restoredDinner = shoppingMealFor(saved.shoppingDinner, restoredWeek, meals) ? saved.shoppingDinner : null;
  const section: NavigationSection = {
    view: saved.view, flow: saved.flow,
    useSoonId: typeof saved.useSoonId === "string" && pantryDateGroups(pantry, currentDate).soon.some(item => item.id === saved.useSoonId)
      ? saved.useSoonId : null,
    pantryFilter: saved.pantryFilter === "soon" || saved.pantryFilter === "past" || saved.pantryFilter === "undated"
      || saved.pantryFilter === "unknown" || saved.pantryFilter === "empty" ? saved.pantryFilter : "all",
    pantryFocusId: typeof saved.pantryFocusId === "string" && pantry.some(item => item.id === saved.pantryFocusId)
      ? saved.pantryFocusId : null,
    ...(saved.view === "pantry" && saved.pantryIngredients ? { pantryIngredients: saved.pantryIngredients } : {}),
    ...(saved.view === "pantry" ? { pantryLocation: normalizePantryLocation(saved.pantryLocation, pantry) } : {}),
    ...(saved.view === "shop" || saved.view === "plan" ? { week: restoredWeek } : {}),
    ...(saved.view === "shop" ? { shoppingDinner: restoredDinner } : {}),
  };
  const detail = restoreRecipeDetail(saved.recipeDetail, catalogRecipes, meals);
  const entry = detail ? { ...section, recipeDetail: detail.reference } : section;
  const sameSection = previous && JSON.stringify({ ...previous, recipeDetail: undefined }) === JSON.stringify(section);
  // A drawer traversal on this section keeps its filters, scroll, and in-flight work.
  const drawerOnly = Boolean(sameSection && (previous?.recipeDetail || saved.recipeDetail));
  return { entry, detail, drawerOnly };
}
