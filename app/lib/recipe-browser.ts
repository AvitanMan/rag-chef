import type { Recipe } from "./recipe-types";
import { canonicalIngredient, normalizePlanningIngredient, parseMeasure } from "./quantities";

export const RECIPE_PAGE_SIZE = 24;

export function recipeCompleteness(recipe: Recipe) {
  return {
    knownServings: Boolean(recipe.servings),
    amountReviewCount: recipe.ingredients.filter((ingredient) => !parseMeasure(normalizePlanningIngredient(ingredient).measure)).length,
  };
}

export function normalizeRecipeSearch(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

/** Name coverage only: this never claims that pantry quantities cover a dinner. */
export function recipePantryDetails(recipe: Recipe, pantry: string[]) {
  const stock = new Set(pantry.map(canonicalIngredient).filter(Boolean));
  const matched: string[] = [];
  const missing: string[] = [];
  for (const ingredient of recipe.ingredients) {
    const name = canonicalIngredient(normalizePlanningIngredient(ingredient).name);
    (name && stock.has(name) ? matched : missing).push(ingredient.name);
  }
  const total = recipe.ingredients.length;
  return { matched, missing, total, coverage: total ? matched.length / total : 0 };
}

/** Match every search word against the title and ingredient names, keeping input order. */
export function filterRecipesBySearch(recipes: readonly Recipe[], query: string): Recipe[] {
  const search = normalizeRecipeSearch(query);
  if (!search) return recipes.slice();
  const words = search.split(" ");
  return recipes.filter(recipe => {
    const haystack = normalizeRecipeSearch([recipe.title, ...recipe.ingredients.map(item => item.name)].join(" "));
    return words.every(word => haystack.includes(word));
  });
}

/** Local catalog browsing only; never calls an AI provider or changes recipes. */
export function browseRecipes(recipes: Recipe[], query: string, pantry: string[]): Recipe[] {
  const search = normalizeRecipeSearch(query);
  return filterRecipesBySearch(recipes, query)
    .map(recipe => ({ recipe, exact: Boolean(search) && normalizeRecipeSearch(recipe.title) === search,
      coverage: recipePantryDetails(recipe, pantry).coverage }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.coverage - a.coverage
      || a.recipe.title.localeCompare(b.recipe.title, "en", { sensitivity: "base" })
      || a.recipe.id.localeCompare(b.recipe.id))
    .map((item) => item.recipe);
}
