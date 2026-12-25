import type { Recipe, RecipeIngredient } from "./recipe-types";
import type { CitrusFruit, PantryStock } from "./kitchen-types";
import { canonicalIngredient, chickpeaChoiceStock, chickpeaFormOptions, citrusPreparation, genericCitrusJuiceFromStock, normalizePlanningIngredient, pantryStockMatches, parseMeasure, pastaRequirementKeys, sourceCookingIngredient } from "./quantities";

export const RECIPE_PAGE_SIZE = 24;

export function recipeCompleteness(recipe: Recipe) {
  return {
    knownServings: Boolean(recipe.servings),
    amountReviewCount: recipe.ingredients.filter(ingredient => sourceCookingIngredient(ingredient).needsReview).length,
  };
}

export function normalizeRecipeSearch(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

export function pantryRequirement(ingredient: RecipeIngredient) {
  const { name, measure } = normalizePlanningIngredient(ingredient);
  return { name, key: canonicalIngredient(name), dimension: parseMeasure(measure)?.dimension, preparation: citrusPreparation(name),
    chickpeaChoice: chickpeaFormOptions(name) };
}

export interface PantryPreparation {
  ingredient: string;
  fruit: CitrusFruit;
  part: "juice" | "zest";
}

/** A fully zested batch still supplies juice. Callers select eligible batches for their date. */
export function pantryNameIndex(entries: readonly (string | PantryStock)[]) {
  const intact = new Set<string>(), juiceOnly = new Set<string>();
  const broaderShapes = new Set<string>();
  const beanEntries: (string | PantryStock)[] = [];
  for (const entry of entries) {
    const name = typeof entry === "string" ? entry : entry.name;
    const key = canonicalIngredient(name);
    if (!key) continue;
    if (typeof entry === "object" && entry.zestedCount) {
      const count = parseMeasure(entry.measure);
      if (count?.dimension === "count" && count.quantity <= entry.zestedCount) {
        juiceOnly.add(key);
        continue;
      }
    }
    intact.add(key);
    for (const broader of pastaRequirementKeys(key)) broaderShapes.add(broader);
    if (/bean|chickpea/i.test(name)) beanEntries.push(entry);
    const generic = genericCitrusJuiceFromStock(key);
    if (generic) intact.add(generic);
  }
  const matches = ({ name, key, dimension, chickpeaChoice }: ReturnType<typeof pantryRequirement>) => {
    if (chickpeaChoice) return false;
    if (/bean|chickpea/i.test(name)) {
      return beanEntries.some(entry => pantryStockMatches(name, dimension, entry, key));
    }
    return Boolean(key) && (intact.has(key) || broaderShapes.has(key));
  };
  const hasChickpeaOption = (options: ReturnType<typeof chickpeaFormOptions>) =>
    options !== null && beanEntries.some(entry => chickpeaChoiceStock(options, entry));
  return { intact, matches, hasChickpeaOption, canPrepare: (prep: NonNullable<ReturnType<typeof citrusPreparation>>) =>
    intact.has(prep.fruit) || (prep.part === "juice" && juiceOnly.has(prep.fruit)) };
}

/** Keep source ingredient names for Chef evidence. */
export function recipePantryDetails(recipe: Recipe, pantry: readonly (string | PantryStock)[]) {
  return indexedRecipePantryDetails(recipe, pantryNameIndex(pantry));
}

export function indexedRecipePantryDetails(recipe: Recipe, stock: ReturnType<typeof pantryNameIndex>) {
  const matched: string[] = [];
  const missing: string[] = [];
  const preparations: PantryPreparation[] = [];
  const chickpeaChoices: string[] = [];
  for (const ingredient of recipe.ingredients) {
    const requirement = pantryRequirement(ingredient);
    const { preparation } = requirement;
    if (stock.matches(requirement)) matched.push(ingredient.name);
    else {
      missing.push(ingredient.name);
      if (preparation && stock.canPrepare(preparation)) preparations.push({ ingredient: ingredient.name, fruit: preparation.fruit, part: preparation.part });
      if (stock.hasChickpeaOption(requirement.chickpeaChoice)) chickpeaChoices.push(ingredient.name);
    }
  }
  const total = recipe.ingredients.length;
  return { matched, missing, total, coverage: total ? matched.length / total : 0,
    ...(preparations.length ? { preparations } : {}), ...(chickpeaChoices.length ? { chickpeaChoices } : {}) };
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
export function browseRecipes(recipes: Recipe[], query: string, pantry: readonly (string | PantryStock)[]): Recipe[] {
  const search = normalizeRecipeSearch(query);
  const stock = pantryNameIndex(pantry);
  return filterRecipesBySearch(recipes, query)
    .map(recipe => {
      const fit = indexedRecipePantryDetails(recipe, stock);
      return { recipe, exact: Boolean(search) && normalizeRecipeSearch(recipe.title) === search,
        coverage: fit.total ? (fit.matched.length + (fit.preparations?.length ?? 0) + (fit.chickpeaChoices?.length ?? 0)) / fit.total : 0 };
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.coverage - a.coverage
      || a.recipe.title.localeCompare(b.recipe.title, "en", { sensitivity: "base" })
      || a.recipe.id.localeCompare(b.recipe.id))
    .map((item) => item.recipe);
}
