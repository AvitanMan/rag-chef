import type { Recipe } from "./recipe-types";
import { canonicalIngredient, normalizePlanningIngredient, pantryIdentityForMeasure } from "./quantities";
import { pantryRequirement, pantryNameIndex, type PantryPreparation } from "./recipe-browser";
import type { PantryStock } from "./kitchen-types";

// A small ranking convention, not a substitution or an assumption about stock.
// Keep exact identities: pepper could mean a vegetable; butter, stock, sauces,
// herbs and unfamiliar labels still count as food ingredients at full weight.
const BASIC_SEASONINGS = new Set([
  "salt", "black pepper", "water", "oil", "olive oil", "vegetable oil",
  "sunflower oil", "canola oil", "rapeseed oil",
]);

/** Ranking-only convention; classification never assumes the ingredient is owned. */
export function isBasicSeasoning(name: string): boolean {
  return BASIC_SEASONINGS.has(canonicalIngredient(normalizePlanningIngredient({ name, measure: "" }).name));
}

export interface PantryRecipeFit {
  /** Unique ingredient identities, retaining the first original source label. */
  matched: string[];
  missing: string[];
  matchedFood: string[];
  missingFood: string[];
  matchedSeasonings: string[];
  missingSeasonings: string[];
  /** Unselected frozen matches remain missing for ranking, and are displayed separately. */
  inFreezer: string[];
  preparations?: PantryPreparation[];
  chickpeaChoices?: string[];
  total: number;
  coverage: number;
  foodTotal: number;
  foodCoverage: number;
}

/** Name fit only. Every missing ingredient stays visible; amounts are not checked. */
export function pantryRecipeFit(recipe: Recipe, pantry: readonly (string | PantryStock)[], freezer: readonly (string | PantryStock)[] = []): PantryRecipeFit {
  const stock = pantryNameIndex(pantry);
  const frozen = pantryNameIndex(freezer);
  const seen = new Set<string>();
  const matched: string[] = [], missing: string[] = [];
  const matchedFood: string[] = [], missingFood: string[] = [];
  const matchedSeasonings: string[] = [], missingSeasonings: string[] = [];
  const inFreezer: string[] = [];
  const preparations: PantryPreparation[] = [];
  const chickpeaChoices: string[] = [];
  for (const ingredient of recipe.ingredients) {
    const requirement = pantryRequirement(ingredient);
    const { key, preparation } = requirement;
    const identity = pantryIdentityForMeasure(requirement.name, requirement.dimension, key);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const available = stock.matches(requirement);
    if (!available && preparation && stock.canPrepare(preparation)) {
      preparations.push({ ingredient: ingredient.name, fruit: preparation.fruit, part: preparation.part });
    } else if (stock.hasChickpeaOption(requirement.chickpeaChoice)) chickpeaChoices.push(ingredient.name);
    else if (!available && (frozen.matches(requirement) || frozen.hasChickpeaOption(requirement.chickpeaChoice))) inFreezer.push(ingredient.name);
    const seasoning = isBasicSeasoning(key);
    (available ? matched : missing).push(ingredient.name);
    (seasoning ? available ? matchedSeasonings : missingSeasonings
      : available ? matchedFood : missingFood).push(ingredient.name);
  }
  const total = matched.length + missing.length;
  const foodTotal = matchedFood.length + missingFood.length;
  return {
    matched, missing, matchedFood, missingFood, matchedSeasonings, missingSeasonings, inFreezer,
    ...(preparations.length ? { preparations } : {}),
    ...(chickpeaChoices.length ? { chickpeaChoices } : {}),
    total, coverage: total ? matched.length / total : 0,
    foodTotal, foodCoverage: foodTotal ? matchedFood.length / foodTotal : 0,
  };
}

/** Prefer meals using saved food, then fewer missing foods; seasoning-only dishes come last. */
export function comparePantryRecipeFit(a: PantryRecipeFit, b: PantryRecipeFit): number {
  const aPrepared = (a.preparations?.length ?? 0) + (a.chickpeaChoices?.length ?? 0);
  const bPrepared = (b.preparations?.length ?? 0) + (b.chickpeaChoices?.length ?? 0);
  return Number(a.foodTotal === 0) - Number(b.foodTotal === 0)
    || Number(b.matchedFood.length + bPrepared > 0) - Number(a.matchedFood.length + aPrepared > 0)
    || (a.missingFood.length - aPrepared) - (b.missingFood.length - bPrepared)
    || b.foodCoverage - a.foodCoverage
    || b.coverage - a.coverage;
}
