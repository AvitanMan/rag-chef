import type { Recipe, RecipeSearchOptions } from "./recipe-types";
import type { PantryStock, PlannedMeal } from "./kitchen-types";
import type { ChefDinnerContext, PantryItem } from "./chef-schema";
import { cookingStepText, requestedCookingStep } from "./recipe-instructions";
import { everydayDirections } from "./everyday-collection";
import { allocateStockForMeals, canonicalIngredient, chickpeaChoiceStock, chickpeaFormOptions, citrusPreparation, formatMeasure, genericCitrusJuiceFromStock, mealReadiness, pantryStockEligibility } from "./quantities";

export type CookingTechniqueGuide = { term: string; explanation: string; sourceName: string; sourceUrl: string; licenseUrl: string };

/** Reviewed technique definitions, separate from any recipe's facts or timings. */
const COOKING_TECHNIQUES = [
  { pattern: /\bboil(?:ing|ed)?\b/i, term: "Boiling", explanation: "Boiling means cooking food in boiling water, with large bubbles rising and breaking continuously at the surface.", sourceUrl: "https://en.wikibooks.org/wiki/Cookbook:Boiling" },
  { pattern: /\bsimmer(?:ing|ed)?\b/i, term: "Simmering", explanation: "Simmering cooks food in liquid below a boil. The liquid moves gently rather than rapidly.", sourceUrl: "https://en.wikibooks.org/wiki/Cookbook:Simmering" },
];

export function focusedCookingStep(recipe: Recipe, query: string, currentStepId?: string, methodStep?: ChefDinnerContext["methodStep"]) {
  const requested = requestedCookingStep(query);
  const evidenceId = methodStep ? methodStep.evidenceId : requested !== undefined ? `S${requested}` : currentStepId;
  const index = evidenceId && /^S[1-9]\d{0,2}$/.test(evidenceId) ? Number(evidenceId.slice(1)) - 1 : -1;
  const text = recipe.instructions[index];
  return text ? { evidenceId: evidenceId!, number: methodStep?.number ?? index + 1, text } : null;
}

function techniqueReference({ term, explanation, sourceUrl }: typeof COOKING_TECHNIQUES[number]): CookingTechniqueGuide {
  return { term, explanation, sourceUrl, sourceName: "Wikibooks Cookbook", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };
}

export function namedTechniqueGuides(term: CookingTechniqueGuide["term"]): CookingTechniqueGuide[] {
  return COOKING_TECHNIQUES.filter(guide => guide.term === term).map(techniqueReference);
}

export function cookingTechniqueGuides(stepText: string, query: string): CookingTechniqueGuide[] {
  const namedTerm = query.trim().match(/^(?:please\s+)?(?:what (?:does|is)|explain|how (?:do|should) i)\s+(boil(?:ing)?|simmer(?:ing)?)\b/i)?.[1];
  if (!isCookingMeaningQuestion(query) && !namedTerm) return [];
  return COOKING_TECHNIQUES.filter(guide => guide.pattern.test(stepText) && (!namedTerm || guide.pattern.test(namedTerm))).map(techniqueReference);
}

/** Only standalone meaning requests; compound or recipe-specific questions still use Chef. */
export function isCookingMeaningQuestion(query: string): boolean {
  return /^(?:please\s+)?(?:what does (?:this|the|this source|the current) (?:step|instruction|direction) mean|what does (?:boil(?:ing)?|simmer(?:ing)?) mean|explain (?:this|the|the current) (?:source )?(?:step|instruction|direction)|what does this mean|how (?:do|should|can) (?:i|we) (?:do|perform) (?:this|that|it|this step))(?:\s+(?:in plain english|in simple terms|simply))?[?.!\s]*$/i.test(query.trim());
}

/** Resolve a named how-to request only when that technique occurs in the step. */
export function asksAboutSourceTechnique(step: string, query: string): boolean {
  const term = query.trim().match(/^(?:what (?:does ([a-z]+) mean|is ([a-z]+))|how (?:do|can|should) i ([a-z]+) (?:it|this|them))[?.!\s]*$/i);
  if (!term) return false;
  const name = (term[1] ?? term[2] ?? term[3]).toLowerCase();
  const forms = [/\bfold(?:ing)?\b/i, /\bknead(?:ing)?\b/i, /\bwhisk(?:ing)?\b/i, /\btoss(?:ing)?\b/i, /\bstir(?:ring)?\b/i, /\bmash(?:ing)?\b/i];
  return forms.some(pattern => pattern.test(name) && pattern.test(step));
}

/** Preserve every source action and restriction before adding term definitions. */
export function focusedCookingMeaningAnswer(step: ReturnType<typeof focusedCookingStep>, query: string, guides: CookingTechniqueGuide[]): string | undefined {
  if (!step || !guides.length || !isCookingMeaningQuestion(query)) return undefined;
  const source = `Source step ${step.number}: ${step.text}`;
  const asksTerm = /^(?:please\s+)?what does (?:boil(?:ing)?|simmer(?:ing)?) mean[?.!\s]*$/i.test(query.trim());
  // A general explanation must never turn a prohibited action into advice.
  // Quoting the complete step also preserves alternatives and conditional bans.
  if (!asksTerm && /\b(?:not|never|without|avoid|don['’]t|doesn['’]t|mustn['’]t|shouldn['’]t)\b/i.test(step.text)) {
    const avoidsBoiling = /\b(?:do not|must not|should not|don['’]t|never|without|avoid)\s+boil(?:ing)?\b(?!\s+(?:over|dry))|\bnot to boiling\b|\bnot\s+(?:to\s+)?(?:let|allow)\b[^.;!?]{0,70}\bboil\b(?!\s+(?:over|dry))/i.test(step.text);
    const boiling = guides.find(guide => guide.term === "Boiling");
    if (avoidsBoiling && boiling) return `${source}\n\nThis step says to avoid boiling. The term reference describes that state: ${boiling.explanation}`;
    return source;
  }
  return `${source}\n\nTerm reference only; follow the source instruction above:\n${guides.map(guide => guide.explanation).join("\n\n")}`;
}

/** Preview explicit planning changes without changing stored amounts or cooking. */
export function chefMealPreview(meal: PlannedMeal, context: ChefDinnerContext): PlannedMeal {
  if (context.purpose === "cooking") return meal;
  return { ...meal, date: context.targetDate ?? meal.date,
    ...(meal.baseServings && context.servings !== undefined ? { servings: context.servings } : {}),
    ...(!meal.baseServings && context.batches !== undefined ? { batches: context.batches } : {}),
  };
}

/** Eligible physical stock, not reservation balances; preserve entered amount notes. */
export function chefPantryProjection(pantry: PantryStock[], date: string): PantryItem[] {
  return pantry.filter(item => pantryStockEligibility(item, date).eligible)
    .map(item => ({ name: item.name, quantity: item.zestedCount
      ? `${item.measure || "Unknown total"} (${formatMeasure(item.zestedCount, "count")} already zested, available for juice)` : item.measure }));
}

export function chefMealReadiness(meal: PlannedMeal, stock: NonNullable<RecipeSearchOptions["stockContext"]>, purpose?: ChefDinnerContext["purpose"], saved = false) {
  // Cooking can happen before the saved date, even in a different week. Only
  // this availability calculation changes date; saved amounts and hashes do not.
  if (purpose === "cooking") return mealReadiness({ ...meal, date: stock.today }, stock.pantry, stock.today);
  const remaining = allocateStockForMeals(stock.meals, stock.pantry, stock.today).pantry;
  if (saved && stock.meals.some(other => other.status !== "cooked" && other.date > meal.date)) {
    const fruits = new Set<string>();
    for (const line of meal.planningIngredients ?? meal.recipe?.ingredients ?? []) {
      const preparation = citrusPreparation(line.name);
      if (preparation) fruits.add(preparation.fruit);
    }
    const chickpeaOptions = (meal.recipe?.ingredients ?? []).map(line => chickpeaFormOptions(`${line.measure} ${line.name}`.trim())).filter(options => options !== null);
    if (fruits.size || chickpeaOptions.length) {
      // Reviewed preparations use the same chronological balance as their Shopping rows.
      const earlier = allocateStockForMeals(stock.meals.filter(other => other.date < meal.date), stock.pantry, stock.today).pantry;
      const byId = new Map(earlier.map(batch => [batch.id, batch]));
      return mealReadiness(meal, remaining.map(batch => {
        const earlierBatch = byId.get(batch.id)!;
        if (chickpeaOptions.some(options => chickpeaChoiceStock(options, earlierBatch))) return earlierBatch;
        const prepared = genericCitrusJuiceFromStock(batch.name) ?? batch.name;
        return fruits.has(citrusPreparation(prepared)?.fruit ?? canonicalIngredient(batch.name)) ? earlierBatch : batch;
      }), stock.today);
    }
  }
  return mealReadiness(meal, remaining, stock.today);
}

export function chefEvidenceRecipe(recipe: Recipe): Recipe {
  const instructions = everydayDirections(recipe);
  return instructions && instructions !== recipe.instructions ? { ...recipe, instructions } : recipe;
}

export async function chefRecipeHash(recipe: Recipe): Promise<string> {
  const ingredients = recipe.ingredients.map(({ name, measure }) => ({ name, measure }));
  const text = JSON.stringify([recipe.id, recipe.title, ingredients, chefEvidenceRecipe(recipe).instructions, recipe.servings ?? null, recipe.sourceUrl, ...(recipe.sourceNotes?.length ? [recipe.sourceNotes] : [])]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function recipeEvidence(recipe: Recipe) {
  return [...recipe.ingredients.map((item, i) => ({ evidenceId: `I${i + 1}`, text: [item.measure, item.name].filter(Boolean).join(" ") })),
    ...recipe.instructions.map((text, i) => ({ evidenceId: `S${i + 1}`, text })),
    ...(recipe.sourceNotes ?? []).map((text, i) => ({ evidenceId: `N${i + 1}`, text }))];
}

/** Keep original IDs and whole source steps. Missing context is explicit. */
export function selectQuestionEvidence(recipe: Recipe, query: string, stepId?: string, stepResolved = false) {
  const all = recipeEvidence(recipe);
  if (!stepId && (all.length <= 12 || /\b(?:full|complete|all)\s+(?:directions|instructions|method)|\bhow\b.*\b(?:make|cook|prepare)\b/i.test(query))) return all;
  const forms: Record<string, string> = { baking: "bake", baked: "bake", boiling: "boil", boiled: "boil", frying: "fry", fried: "fry", simmering: "simmer", simmered: "simmer", melting: "melt", melted: "melt", mixing: "mix", mixed: "mix", draining: "drain", drained: "drain", cooling: "cool", cooled: "cool", stirring: "stir", stirred: "stir" };
  const words = (text: string) => (text.toLowerCase().match(/[a-z]{3,}/g) ?? []).map((word) => forms[word] ?? word);
  const stopWords = new Set("what which does this that with recipe source step steps direction directions instruction instructions method please explain mentions how long much time should would could can the and for are was were have has from into say says tell me about".split(" "));
  const terms = new Set(words(query).filter((term) => !stopWords.has(term)));
  const selected = new Set(recipe.ingredients.map((_, index) => `I${index + 1}`));
  const current = stepId ? Number(stepId.slice(1)) - 1 : -1;
  const addStep = (index: number) => {
    for (const nearby of [index - 1, index, index + 1]) if (recipe.instructions[nearby]) selected.add(`S${nearby + 1}`);
  };
  if (current >= 0) addStep(current);
  const requestedStep = stepResolved ? undefined : requestedCookingStep(query);
  if (requestedStep !== undefined && recipe.instructions[requestedStep - 1]) addStep(requestedStep - 1);
  const timing = /\b(?:how long|how much time|duration|timing|minutes?|hours?|seconds?)\b/i.test(query);
  const temperature = /\b(?:temperature|degrees?|what heat|how hot|oven setting|preheat)\b/i.test(query);
  const doneness = /\b(?:done|doneness|ready|finished|tender|cooked through)\b/i.test(query);
  const scored = recipe.instructions.map((text, index) => ({ index, score: [...terms].filter((term) => words(text).includes(term)).length
    + (timing && /\b(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|overnight)\b/i.test(text) ? 3 : 0)
    + (temperature && /\b(?:preheat|temperature|degrees?)\b|°\s*[cf]\b|\b\d+\s*[cf]\b|\bgas mark\b/i.test(text) ? 3 : 0)
    + (doneness && /\b(?:until|golden|tender|crisp|browned|set|cooked through)\b/i.test(text) ? 2 : 0) }));
  for (const item of scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 6)) {
    addStep(item.index);
  }
  // A weak match is not evidence that the source lacks an answer. Fall back to
  // the complete method when it fits; keep large methods explicitly partial.
  if (selected.size === recipe.ingredients.length) {
    if (all.reduce((size, item) => size + item.text.length, 0) <= 16_000) return all;
    for (const index of [0, 1, 2, recipe.instructions.length - 2, recipe.instructions.length - 1]) addStep(index);
  }
  return all.filter((item) => selected.has(item.evidenceId) || item.evidenceId.startsWith("N"));
}

function matchingCookingSteps(source: string[], instructions: string[], step: number): number[] {
  const n = instructions.length, m = source.length;
  const prefix = Array.from({ length: n + 1 }, () => Array<boolean>(m + 1).fill(false));
  const suffix = Array.from({ length: n + 1 }, () => Array<boolean>(m + 1).fill(false));
  prefix[0].fill(true); suffix[n].fill(true);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) prefix[i][j] = prefix[i][j - 1] || instructions[i - 1] === source[j - 1] && prefix[i - 1][j - 1];
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) suffix[i][j] = suffix[i][j + 1] || instructions[i] === source[j] && suffix[i + 1][j + 1];
  return source.flatMap((text, index) => text === instructions[step] && prefix[step][index] && suffix[step + 1][index + 1] ? [index] : []);
}

/** Prefer exact evidence; older/display-only numbering may match only uniquely. */
export function cookingSourceStep(recipe: Recipe, instructions: string[], step: number): string | undefined {
  if (step < 0 || step >= instructions.length) return undefined;
  if (everydayDirections(recipe, instructions)) return `S${step + 1}`;
  const exact = matchingCookingSteps(recipe.instructions, instructions, step);
  const matches = exact.length ? exact : matchingCookingSteps(recipe.instructions.map(cookingStepText), instructions.map(cookingStepText), step);
  if (matches.length !== 1) return undefined;
  const index = matches[0], current = everydayDirections(recipe);
  // A customized method can include a legacy step whose authored wording changed.
  if (current && current[index] !== recipe.instructions[index]) return undefined;
  return `S${index + 1}`;
}

export function cookingMethodStep(recipe: Recipe, instructions: string[], current: number, currentId: string | undefined, query: string): ChefDinnerContext["methodStep"] {
  const requested = requestedCookingStep(query);
  if (requested === undefined && !currentId && /\b(?:original|whole|entire) recipe\b/i.test(query)) return undefined;
  const number = requested ?? current + 1;
  return { number, evidenceId: number === current + 1 ? currentId : cookingSourceStep(recipe, instructions, number - 1) };
}

export async function chefMealHash(meal: import("./kitchen-types").PlannedMeal): Promise<string> {
  const text = JSON.stringify([meal.id, meal.recipeId, meal.recipe, meal.planningIngredients ?? null, meal.personalAmountIndices ?? null, meal.baseServings, meal.servings, meal.batches, meal.ingredientOverrides,
    ...(meal.citrusChoices?.length ? [meal.citrusChoices] : []), ...(meal.chickpeaChoices?.length ? [meal.chickpeaChoices] : [])]);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
