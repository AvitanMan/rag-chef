import { DEMO_RECIPES, DEMO_SOURCE } from "./demo-recipes";
import { previousEverydayMethods } from "./everyday-legacy-directions";
import type { Recipe } from "./recipe-types";

/** A named collection of bundled originals, not a quality claim about imported recipes. */
export const EVERYDAY_RECIPES = DEMO_RECIPES.filter(recipe => recipe.tags.includes("everyday"));

function sameSteps(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((step, index) => step === right[index]);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b, "en"))
    .map(([key, entry]) => [key, canonical(entry)]));
  return value;
}

/** Recognize complete, catalog-namespaced snapshots. Catalog reads join attribution
 * from the starter collection; a bundled snapshot can retain the recipe source URL. */
export function exactBundledOriginal(recipe: Recipe): Recipe | undefined {
  const original = DEMO_RECIPES.find(item => recipe.id === `${DEMO_SOURCE.id}:${item.id}`);
  if (!original || (recipe.source.url !== DEMO_SOURCE.url && recipe.source.url !== original.source.url)) return undefined;
  if (!sameSteps(recipe.instructions, original.instructions) &&
      !previousEverydayMethods(original.id).some(method => sameSteps(recipe.instructions, method))) return undefined;
  const expected = { ...original, id: recipe.id, source: { ...original.source, url: recipe.source.url }, instructions: recipe.instructions };
  return JSON.stringify(canonical(recipe)) === JSON.stringify(canonical(expected)) ? original : undefined;
}

/** Give an exact original its current authored method while retaining the stored
 * snapshot, step indices and content hash. A separately saved cooking method must
 * match in full before its steps may be displayed using the current wording. */
export function everydayDirections(recipe: Recipe, savedMethod?: readonly string[]): string[] | undefined {
  const original = exactBundledOriginal(recipe);
  if (!original?.tags.includes("everyday")) return undefined;
  if (savedMethod && !sameSteps(savedMethod, recipe.instructions) && !sameSteps(savedMethod, original.instructions)) return undefined;
  return sameSteps(recipe.instructions, original.instructions) ? recipe.instructions : original.instructions;
}

export function isEverydayRecipe(recipe: Recipe): boolean {
  return EVERYDAY_RECIPES.some(original => recipe.id === `${DEMO_SOURCE.id}:${original.id}`
    && recipe.sourceUrl === original.sourceUrl);
}

export function missingEverydayRecipeCount(recipes: readonly Recipe[]): number {
  const ids = new Set(recipes.filter(isEverydayRecipe).map(recipe => recipe.id));
  return EVERYDAY_RECIPES.filter(recipe => !ids.has(`${DEMO_SOURCE.id}:${recipe.id}`)).length;
}

/** Display an authored introduction, never generate an unsupported description. */
export function recipeIntroduction(recipe: Recipe): string | undefined {
  const prefix = "About this dish: ";
  return recipe.sourceNotes?.find(note => note.startsWith(prefix))?.slice(prefix.length);
}
