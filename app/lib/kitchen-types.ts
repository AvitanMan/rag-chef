import type { Recipe, RecipeIngredient } from "./recipe-types";

export const COOKING_PROFILE_LIMITS = { items: 100, text: 120 } as const;
export const DINNER_AMOUNT_LIMITS = {
  servings: { min: 1, max: 100, step: 1 },
  batches: { min: 0.25, max: 20, step: 0.25 },
} as const;

export interface CookingProfile {
  version: 1;
  allergies: string[];
  diet: string;
  dislikes: string[];
  skillLevel: string;
  budget: string;
  equipment: string[];
}

export const DEFAULT_COOKING_PROFILE: CookingProfile = {
  version: 1, allergies: [], diet: "No restriction", dislikes: [],
  skillLevel: "Confident beginner", budget: "Medium", equipment: ["Oven", "Stovetop"],
};

export const PANTRY_LOCATION_VALUES = ["fridge", "freezer", "cupboard", "spice-rack"] as const;
export type PantryLocation = typeof PANTRY_LOCATION_VALUES[number];

export const CITRUS_FRUITS = ["lemon", "lime", "orange"] as const;
export type CitrusFruit = typeof CITRUS_FRUITS[number];
export interface CitrusChoice {
  fruit: CitrusFruit;
  /** The ingredient lines and amounts the cook reviewed. */
  basis: string;
  /** A null count means the cook chose to buy the prepared ingredient. */
  count: number | null;
}

export type ChickpeaForm = "dry" | "cooked" | "canned";
export function isChickpeaForm(value: unknown): value is ChickpeaForm {
  return value === "dry" || value === "cooked" || value === "canned";
}
export interface ChickpeaChoice {
  ingredientIndex: number;
  sourceName: string;
  form: ChickpeaForm;
  /** The cook applied the dinner override or personal amount to this form. */
  useSavedAmount?: boolean;
}

export interface PantryStock {
  id: string;
  name: string;
  measure: string;
  /** User-entered planning date, inclusive; absence means the date is unknown. */
  useBy?: string;
  /** User-chosen storage only; absence means Unsorted. */
  location?: PantryLocation;
  /** Fruit in this batch that still supplies juice after its zest was used. */
  zestedCount?: number;
}

export interface PantryDeduction {
  pantryId: string;
  name?: string;
  before: string;
  after: string;
  useBy?: string;
  location?: PantryLocation;
  zestedBefore?: number;
  zestedAfter?: number;
  /** Confirmed fruit used from a batch whose total count is unknown. */
  fruitUsed?: number;
}

/** Personal planning quantities for exactly one version of a source recipe. */
export interface PersonalRecipeAmounts {
  contentHash: string;
  referenceServings: number | null;
  amounts: Array<{ ingredientIndex: number; originalName: string; measure: string }>;
}

export interface PlannedMeal {
  id: string;
  date: string;
  recipeId: string;
  recipe: Recipe | null;
  title: string;
  baseServings: number | null;
  servings: number | null;
  batches: number;
  locked: boolean;
  status: "planned" | "cooked";
  ingredientOverrides: Record<string, string>;
  citrusChoices?: CitrusChoice[];
  chickpeaChoices?: ChickpeaChoice[];
  planningIngredients?: RecipeIngredient[];
  /** Frozen with the dinner; later edits to personal defaults do not affect it. */
  personalAmountIndices?: number[];
  completion?: {
    id: string;
    at: string;
    deductions: PantryDeduction[];
  };
}

export interface KitchenState {
  schemaVersion: 2;
  pantry: PantryStock[];
  meals: Record<string, PlannedMeal>;
  shoppingChecked: Record<string, boolean>;
  /** A new ID each time an unchecked item is marked bought again. */
  shoppingCycles?: Record<string, string>;
  /** Reviewed purchases, retained independently of changing shopping totals. */
  shoppingPurchases?: ShoppingPurchase[];
  /** Recipe identities only; current catalog permissions and exclusions still apply. */
  favoriteRecipeIds?: string[];
  /** Optional for older kitchens; new edits and backups preserve the shared profile. */
  cookingProfile?: CookingProfile;
  personalRecipeAmounts?: Record<string, PersonalRecipeAmounts>;
  migratedLegacy: boolean;
}

export interface ShoppingPurchase {
  id: string;
  week: string;
  at: string;
  items: Array<{ key: string; cycleId?: string; pantry: PantryStock }>;
}

export interface KitchenDocument {
  revision: number;
  state: KitchenState | null;
  updatedAt: string | null;
}

export const EMPTY_KITCHEN: KitchenState = {
  schemaVersion: 2,
  pantry: [],
  meals: {},
  shoppingChecked: {},
  migratedLegacy: false,
};

export function mealScale(meal: PlannedMeal): number {
  return meal.baseServings && meal.servings
    ? meal.servings / meal.baseServings
    : meal.batches;
}
