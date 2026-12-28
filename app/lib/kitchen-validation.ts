import { CITRUS_FRUITS, COOKING_PROFILE_LIMITS, DEFAULT_COOKING_PROFILE, isChickpeaForm, PANTRY_LOCATION_VALUES, type ChickpeaForm, type CitrusChoice, type CitrusFruit, type CookingProfile, type KitchenState, type PlannedMeal } from "./kitchen-types";
import type { Recipe } from "./recipe-types";
import { canonicalIngredient, chickpeaFormMeasure, chickpeaFormOptions, parseMeasure, personalAmountInputProblem, type ChickpeaFormOptions } from "./quantities";

export const MAX_KITCHEN_BODY_BYTES = 2_000_000;
const MAX_MEALS = 2_000;
const MAX_PANTRY_ITEMS = 500;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

type RecordValue = Record<string, unknown>;
export class KitchenValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KitchenValidationError";
  }
}

function invalid(path: string, description: string): never {
  throw new KitchenValidationError(`${path} ${description}.`);
}

function record(value: unknown, path: string): RecordValue {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    invalid(path, "must be an object");
  }
  const result = value as RecordValue;
  for (const key of Object.keys(result)) {
    if (FORBIDDEN_KEYS.has(key)) invalid(path, "contains an unsafe field");
  }
  return result;
}

function fields(
  value: RecordValue,
  required: readonly string[],
  optional: readonly string[],
  path: string,
): void {
  const allowed = new Set([...required, ...optional]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    invalid(path, "contains an unknown field");
  }
  if (required.some((key) => !Object.hasOwn(value, key))) {
    invalid(path, "is missing a required field");
  }
}

function string(
  value: unknown,
  path: string,
  maxLength: number,
  allowEmpty = false,
): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length > maxLength ||
    (!allowEmpty && !value.trim()) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  ) {
    invalid(path, `must be ${allowEmpty ? "a" : "a nonempty"} string of at most ${maxLength} characters`);
  }
}

function boolean(value: unknown, path: string): void {
  if (typeof value !== "boolean") invalid(path, "must be a boolean");
}

export function pantryLocationInputProblem(value: unknown): string {
  return value === undefined || PANTRY_LOCATION_VALUES.some(location => location === value)
    ? "" : "Choose Fridge, Freezer, Cupboard, Spice rack, or Unsorted.";
}

function location(value: unknown, path: string): void {
  if (value === undefined || pantryLocationInputProblem(value)) invalid(path, "must be a supported storage location");
}

function positiveNumber(value: unknown, path: string, maximum: number): void {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > maximum
  ) {
    invalid(path, `must be a finite positive number no greater than ${maximum}`);
  }
}

export function isCitrusFruit(value: unknown): value is CitrusFruit {
  return CITRUS_FRUITS.some(fruit => fruit === value);
}

export function validateCitrusChoice(value: unknown, path: string): asserts value is CitrusChoice {
  const choice = record(value, path);
  fields(choice, ["fruit", "basis", "count"], [], path);
  if (!isCitrusFruit(choice.fruit)) invalid(path, "has an unsupported citrus fruit");
  string(choice.basis, `${path}.basis`, MAX_KITCHEN_BODY_BYTES);
  if (choice.count !== null) positiveNumber(choice.count, `${path}.count`, 1_000_000_000);
}

function validateZestedCount(value: unknown, name: unknown, measure: unknown, path: string): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000_000
    || typeof name !== "string" || !isCitrusFruit(canonicalIngredient(name))) invalid(path, "requires a valid zested fruit count");
  const amount = parseMeasure(measure as string);
  if (amount && (amount.dimension !== "count" || value > amount.quantity)) invalid(path, "must fit the whole fruit count");
}

function array(value: unknown, path: string, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) {
    invalid(path, `must be an array of at most ${maximum} items`);
  }
  return value;
}

function date(value: unknown, path: string): asserts value is string {
  string(value, path, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    invalid(path, "must be a calendar date in YYYY-MM-DD format");
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value ||
    Number(value.slice(0, 4)) < 1
  ) {
    invalid(path, "must be a valid calendar date");
  }
}

function timestamp(value: unknown, path: string): void {
  string(value, path, 24);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    invalid(path, "must be a UTC ISO timestamp");
  }
  date(value.slice(0, 10), path);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    invalid(path, "must be a valid UTC timestamp");
  }
}

function url(value: unknown, path: string): void {
  string(value, path, 2_048);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    invalid(path, "must be an absolute HTTP(S) URL");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password
  ) {
    invalid(path, "must be an HTTP(S) URL without credentials");
  }
}

/** Preserve useful free text ("to taste") but reject unsafe numeric quantities. */
function measure(value: unknown, path: string): void {
  string(value, path, 160, true);
  const normalized = value.trim().replaceAll("−", "-");
  if (
    /\b(?:nan|infinity|infinite)\b/i.test(normalized) ||
    /^-\s*(?:\d|\.)/.test(normalized)
  ) {
    invalid(path, "contains an invalid quantity");
  }
  for (const fraction of normalized.matchAll(/\d+(?:\.\d+)?\s*\/\s*([+-]?\d+(?:\.\d+)?)/g)) {
    if (Number(fraction[1]) <= 0) invalid(path, "contains an invalid fraction denominator");
  }
  // Covers decimals, fractional numerators, ranges, and scientific notation.
  // A bounded numeric token is checked even if followed by a free-text unit.
  for (const token of normalized.match(/\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g) ?? []) {
    const amount = Number(token);
    if (!Number.isFinite(amount) || amount > 1_000_000_000) {
      invalid(path, "contains an out-of-range quantity");
    }
  }
}

/** The editor and persistence boundary accept the same numeric and free-text amounts. */
export function measureInputProblem(value: string): string {
  try { measure(value, "Amount"); return ""; }
  catch (error) { return error instanceof Error ? error.message : "Enter a valid amount."; }
}

export function chickpeaAmountInputProblem(form: ChickpeaForm, value: string, options: ChickpeaFormOptions): string {
  const problem = measureInputProblem(value);
  if (problem || !value.trim() || !options.cannedMeasure) return problem;
  const cans = parseMeasure(value)?.dimension === "count:can";
  if (form === "canned" && !cans) return "Enter a count of 15 oz cans, such as 1 can or 0.5 can.";
  return form === "cooked" && cans ? "Enter an amount of cooked, drained chickpeas, such as 1 cup." : "";
}

export function validateRecipeSnapshot(value: unknown, path = "recipe"): asserts value is Recipe {
  const item = record(value, path);
  fields(
    item,
    ["id", "title", "image", "category", "cuisine", "source", "sourceUrl", "ingredients", "instructions", "tags"],
    ["servings", "sourceNotes"],
    path,
  );
  string(item.id, `${path}.id`, 200);
  string(item.title, `${path}.title`, 300);
  if (item.image !== null && item.image !== "") url(item.image, `${path}.image`);
  string(item.category, `${path}.category`, 120, true);
  string(item.cuisine, `${path}.cuisine`, 120, true);
  const source = record(item.source, `${path}.source`);
  fields(source, ["name", "url"], ["licenseId", "licenseUrl", "attributionText"], `${path}.source`);
  string(source.name, `${path}.source.name`, 200);
  if (Object.hasOwn(source, "licenseId")) string(source.licenseId, `${path}.source.licenseId`, 120);
  if (Object.hasOwn(source, "licenseUrl")) url(source.licenseUrl, `${path}.source.licenseUrl`);
  if (Object.hasOwn(source, "attributionText")) string(source.attributionText, `${path}.source.attributionText`, 2_000);
  const localStarter = source.name === "Local starter" && source.url === "#source-note" && item.sourceUrl === "#source-note";
  if (!localStarter) {
    url(source.url, `${path}.source.url`);
    url(item.sourceUrl, `${path}.sourceUrl`);
  }
  array(item.ingredients, `${path}.ingredients`, 200).forEach((ingredient, index) => {
    const ingredientPath = `${path}.ingredients[${index}]`;
    const entry = record(ingredient, ingredientPath);
    fields(entry, ["name", "measure"], [], ingredientPath);
    string(entry.name, `${ingredientPath}.name`, 200);
    measure(entry.measure, `${ingredientPath}.measure`);
  });
  array(item.instructions, `${path}.instructions`, 300).forEach((step, index) => {
    string(step, `${path}.instructions[${index}]`, 4_000);
  });
  array(item.tags, `${path}.tags`, 40).forEach((tag, index) => {
    string(tag, `${path}.tags[${index}]`, 120);
  });
  if (Object.hasOwn(item, "servings")) {
    positiveNumber(item.servings, `${path}.servings`, 10_000);
  }
  if (Object.hasOwn(item, "sourceNotes")) array(item.sourceNotes, `${path}.sourceNotes`, 20).forEach((note, index) => string(note, `${path}.sourceNotes[${index}]`, 2000));
}

function meal(value: unknown, path: string, day: string): asserts value is PlannedMeal {
  const item = record(value, path);
  fields(
    item,
    ["id", "date", "recipeId", "recipe", "title", "baseServings", "servings", "batches", "locked", "status", "ingredientOverrides"],
    ["completion", "planningIngredients", "personalAmountIndices", "citrusChoices", "chickpeaChoices"],
    path,
  );
  string(item.id, `${path}.id`, 200);
  date(item.date, `${path}.date`);
  if (item.date !== day) invalid(path, "must match its calendar date key");
  string(item.recipeId, `${path}.recipeId`, 200);
  string(item.title, `${path}.title`, 300);
  if (item.recipe !== null) {
    validateRecipeSnapshot(item.recipe, `${path}.recipe`);
    if (item.recipe.id !== item.recipeId) {
      invalid(path, "has a recipe snapshot with a mismatched id");
    }
  }
  if (item.baseServings !== null) positiveNumber(item.baseServings, `${path}.baseServings`, 10_000);
  if (Object.hasOwn(item, "planningIngredients")) {
    const ingredients = array(item.planningIngredients, `${path}.planningIngredients`, 200);
    if (item.recipe === null || ingredients.length !== (item.recipe as Recipe).ingredients.length) invalid(path, "has mismatched planning ingredients");
    ingredients.forEach((value, index) => {
      const entry = record(value, `${path}.planningIngredients[${index}]`);
      fields(entry, ["name", "measure"], [], path);
      string(entry.name, `${path}.planningIngredients[${index}].name`, 200);
      measure(entry.measure, `${path}.planningIngredients[${index}].measure`);
    });
  }
  if (Object.hasOwn(item, "personalAmountIndices")) {
    const indices = array(item.personalAmountIndices, `${path}.personalAmountIndices`, 200);
    const ingredients = item.planningIngredients as Recipe["ingredients"] | undefined;
    if (!ingredients || new Set(indices).size !== indices.length) invalid(path, "has invalid personal amount indices");
    for (const index of indices) {
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= ingredients.length) invalid(path, "has an invalid personal amount index");
      if (!ingredients[index].measure.trim() || personalAmountInputProblem(ingredients[index].measure)) invalid(path, "has an invalid captured personal amount");
    }
  }
  if (item.servings !== null) positiveNumber(item.servings, `${path}.servings`, 10_000);
  if ((item.baseServings === null) !== (item.servings === null)) {
    invalid(path, "must provide both baseServings and servings, or neither");
  }
  if (typeof item.baseServings === "number" && typeof item.servings === "number") {
    positiveNumber(item.servings / item.baseServings, `${path}.servingScale`, 1_000);
  }
  positiveNumber(item.batches, `${path}.batches`, 1_000);
  boolean(item.locked, `${path}.locked`);
  if (item.status !== "planned" && item.status !== "cooked") {
    invalid(`${path}.status`, "must be planned or cooked");
  }
  const overrides = record(item.ingredientOverrides, `${path}.ingredientOverrides`);
  if (Object.keys(overrides).length > 200) invalid(path, "has too many ingredient overrides");
  for (const [key, value] of Object.entries(overrides)) {
    string(key, `${path}.ingredientOverrides key`, 200);
    measure(value, `${path}.ingredientOverrides.${key}`);
  }
  if (Object.hasOwn(item, "citrusChoices")) {
    const fruits = new Set<CitrusFruit>();
    for (const choice of array(item.citrusChoices, `${path}.citrusChoices`, CITRUS_FRUITS.length)) {
      validateCitrusChoice(choice, `${path}.citrusChoices item`);
      if (fruits.has(choice.fruit)) invalid(path, "has duplicate citrus choices");
      fruits.add(choice.fruit);
    }
  }
  if (Object.hasOwn(item, "chickpeaChoices")) {
    const indices = new Set<number>();
    const source = (item.recipe as Recipe | null)?.ingredients;
    for (const value of array(item.chickpeaChoices, `${path}.chickpeaChoices`, 200)) {
      const choice = record(value, `${path}.chickpeaChoices item`);
      fields(choice, ["ingredientIndex", "sourceName", "form"], ["useSavedAmount"], path);
      const index = choice.ingredientIndex;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || indices.has(index)) invalid(path, "has an invalid or duplicate chickpea choice index");
      const line = source?.[index];
      const options = line && chickpeaFormOptions(`${line.measure} ${line.name}`.trim());
      if (!options || choice.sourceName !== line.name) invalid(path, "has a chickpea choice that does not match its source ingredient");
      if (!isChickpeaForm(choice.form) || !chickpeaFormMeasure(options, choice.form)) invalid(path, "has a chickpea form the source does not offer");
      if (Object.hasOwn(choice, "useSavedAmount")) boolean(choice.useSavedAmount, `${path}.chickpeaChoices.useSavedAmount`);
      if (choice.useSavedAmount) {
        const personalAmount = (item.personalAmountIndices as number[] | undefined)?.includes(index)
          ? (item.planningIngredients as Recipe["ingredients"])[index].measure : undefined;
        const confirmed = (overrides[index] as string | undefined)?.trim() || personalAmount;
        if (!confirmed) invalid(path, "has a chickpea choice without its confirmed amount");
        if (chickpeaAmountInputProblem(choice.form, confirmed, options)) invalid(path, "has an incompatible amount for its chosen chickpea form");
      }
      indices.add(index);
    }
  }
  if (item.status === "cooked") {
    const completion = record(item.completion, `${path}.completion`);
    fields(completion, ["id", "at", "deductions"], [], `${path}.completion`);
    string(completion.id, `${path}.completion.id`, 200);
    timestamp(completion.at, `${path}.completion.at`);
    const pantryIds = new Set<string>();
    array(completion.deductions, `${path}.completion.deductions`, MAX_PANTRY_ITEMS)
      .forEach((deduction, index) => {
        const deductionPath = `${path}.completion.deductions[${index}]`;
        const entry = record(deduction, deductionPath);
        fields(entry, ["pantryId", "before", "after"], ["name", "useBy", "location", "zestedBefore", "zestedAfter", "fruitUsed"], deductionPath);
        string(entry.pantryId, `${deductionPath}.pantryId`, 200);
        if (Object.hasOwn(entry, "name")) string(entry.name, `${deductionPath}.name`, 200);
        if (Object.hasOwn(entry, "useBy")) date(entry.useBy, `${deductionPath}.useBy`);
        if (Object.hasOwn(entry, "location")) location(entry.location, `${deductionPath}.location`);
        if (pantryIds.has(entry.pantryId)) invalid(deductionPath, "duplicates a pantry deduction");
        pantryIds.add(entry.pantryId);
        measure(entry.before, `${deductionPath}.before`);
        measure(entry.after, `${deductionPath}.after`);
        if (Object.hasOwn(entry, "fruitUsed")) {
          positiveNumber(entry.fruitUsed, `${deductionPath}.fruitUsed`, 1_000_000_000);
          if (typeof entry.name !== "string" || !isCitrusFruit(canonicalIngredient(entry.name))
            || parseMeasure(entry.before as string) || entry.before !== entry.after) invalid(deductionPath, "requires an unchanged uncounted fruit batch");
        }
        if (Object.hasOwn(entry, "zestedBefore") || Object.hasOwn(entry, "zestedAfter")) {
          validateZestedCount(entry.zestedBefore, entry.name, entry.before, `${deductionPath}.zestedBefore`);
          validateZestedCount(entry.zestedAfter, entry.name, entry.after, `${deductionPath}.zestedAfter`);
        }
      });
  } else if (Object.hasOwn(item, "completion")) {
    invalid(path, "cannot contain a completion before it is cooked");
  }
}

export function validateCookingProfile(value: unknown): asserts value is CookingProfile {
  const profile = record(value, "cookingProfile");
  fields(profile, ["version", "allergies", "diet", "dislikes", "skillLevel", "budget", "equipment"], [], "cookingProfile");
  if (profile.version !== 1) invalid("cookingProfile.version", "must be 1");
  for (const key of ["allergies", "dislikes", "equipment"] as const) {
    const values = array(profile[key], `cookingProfile.${key}`, COOKING_PROFILE_LIMITS.items);
    values.forEach(item => string(item, `cookingProfile.${key} item`, COOKING_PROFILE_LIMITS.text));
    if (new Set(values).size !== values.length) invalid(`cookingProfile.${key}`, "contains duplicates");
  }
  for (const key of ["diet", "skillLevel", "budget"] as const) string(profile[key], `cookingProfile.${key}`, COOKING_PROFILE_LIMITS.text);
}

/** Only migrate recognizable browser preferences; stored kitchen profiles remain authoritative. */
export function parseLegacyCookingProfile(value: unknown): CookingProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const legacy = value as Record<string, unknown>;
  const keys = ["allergies", "diet", "dislikes", "skillLevel", "budget", "equipment"] as const;
  if (!keys.some(key => Object.hasOwn(legacy, key))) return null;
  const candidate = { ...structuredClone(DEFAULT_COOKING_PROFILE), ...Object.fromEntries(keys.filter(key => Object.hasOwn(legacy, key)).map(key => [key, legacy[key]])) };
  try { validateCookingProfile(candidate); return candidate; } catch { return null; }
}

export function validateKitchenState(value: unknown): asserts value is KitchenState {
  const state = record(value, "state");
  fields(state, ["schemaVersion", "pantry", "meals", "shoppingChecked", "migratedLegacy"], ["shoppingPurchases", "shoppingCycles", "favoriteRecipeIds", "cookingProfile", "personalRecipeAmounts"], "state");
  if (state.schemaVersion !== 2) invalid("state.schemaVersion", "must be 2");
  boolean(state.migratedLegacy, "state.migratedLegacy");
  if (Object.hasOwn(state, "personalRecipeAmounts")) {
    const recipes = record(state.personalRecipeAmounts, "state.personalRecipeAmounts");
    if (Object.keys(recipes).length > 1000) invalid("state.personalRecipeAmounts", "has too many recipes");
    for (const [recipeId, value] of Object.entries(recipes)) {
      string(recipeId, "state.personalRecipeAmounts key", 200);
      const path = `state.personalRecipeAmounts.${recipeId}`;
      const personal = record(value, path);
      fields(personal, ["contentHash", "referenceServings", "amounts"], [], path);
      if (typeof personal.contentHash !== "string" || !/^[a-f0-9]{64}$/.test(personal.contentHash)) invalid(path, "has an invalid source content hash");
      if (personal.referenceServings !== null) positiveNumber(personal.referenceServings, `${path}.referenceServings`, 10_000);
      const amounts = array(personal.amounts, `${path}.amounts`, 200);
      if (!amounts.length) invalid(path, "must contain a personal amount");
      const indices = new Set<number>();
      for (const value of amounts) {
        const amount = record(value, `${path}.amounts item`);
        fields(amount, ["ingredientIndex", "originalName", "measure"], [], path);
        const index = amount.ingredientIndex;
        if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= 200 || indices.has(index)) invalid(path, "has an invalid or duplicate ingredient index");
        indices.add(index);
        string(amount.originalName, `${path}.originalName`, 200);
        measure(amount.measure, `${path}.measure`);
        if (!(amount.measure as string).trim() || personalAmountInputProblem(amount.measure as string)) invalid(path, "requires positive measured personal amounts");
      }
    }
  }
  if (Object.hasOwn(state, "cookingProfile")) validateCookingProfile(state.cookingProfile);
  if (Object.hasOwn(state, "favoriteRecipeIds")) {
    const favorites = array(state.favoriteRecipeIds, "state.favoriteRecipeIds", 1000);
    favorites.forEach(id => string(id, "state.favoriteRecipeIds item", 200));
    if (new Set(favorites).size !== favorites.length) invalid("state.favoriteRecipeIds", "contains duplicate recipes");
  }
  const pantryIds = new Set<string>();
  array(state.pantry, "state.pantry", MAX_PANTRY_ITEMS).forEach((stock, index) => {
    const path = `state.pantry[${index}]`;
    const item = record(stock, path);
    fields(item, ["id", "name", "measure"], ["useBy", "location", "zestedCount"], path);
    string(item.id, `${path}.id`, 200);
    if (pantryIds.has(item.id)) invalid(path, "duplicates a pantry id");
    pantryIds.add(item.id);
    string(item.name, `${path}.name`, 200);
    measure(item.measure, `${path}.measure`);
    if (Object.hasOwn(item, "zestedCount")) validateZestedCount(item.zestedCount, item.name, item.measure, `${path}.zestedCount`);
    if (Object.hasOwn(item, "useBy")) date(item.useBy, `${path}.useBy`);
    if (Object.hasOwn(item, "location")) location(item.location, `${path}.location`);
  });
  const meals = record(state.meals, "state.meals");
  if (Object.keys(meals).length > MAX_MEALS) invalid("state.meals", `accepts at most ${MAX_MEALS} meals`);
  const mealIds = new Set<string>();
  const completionIds = new Set<string>();
  for (const [day, value] of Object.entries(meals)) {
    date(day, "state.meals key");
    meal(value, `state.meals.${day}`, day);
    if (mealIds.has(value.id)) invalid("state.meals", "contains duplicate meal ids");
    mealIds.add(value.id);
    if (value.completion) {
      if (completionIds.has(value.completion.id)) invalid("state.meals", "contains duplicate completion ids");
      completionIds.add(value.completion.id);
    }
  }
  const checked = record(state.shoppingChecked, "state.shoppingChecked");
  if (Object.keys(checked).length > 3_000) invalid("state.shoppingChecked", "has too many checked items");
  for (const [key, value] of Object.entries(checked)) {
    string(key, "state.shoppingChecked key", 500);
    boolean(value, `state.shoppingChecked.${key}`);
  }
  if (Object.hasOwn(state, "shoppingCycles")) {
    const cycles = record(state.shoppingCycles, "state.shoppingCycles");
    if (Object.keys(cycles).length > 3_000) invalid("state.shoppingCycles", "has too many shopping cycles");
    for (const [key, value] of Object.entries(cycles)) {
      string(key, "state.shoppingCycles key", 500);
      string(value, `state.shoppingCycles.${key}`, 200);
    }
  }
  if (Object.hasOwn(state, "shoppingPurchases")) {
    const purchaseIds = new Set<string>(), purchaseKeys = new Set<string>(), stockIds = new Set<string>();
    let total = 0;
    array(state.shoppingPurchases, "state.shoppingPurchases", 500).forEach((value, index) => {
      const path = `state.shoppingPurchases[${index}]`, purchase = record(value, path);
      fields(purchase, ["id", "week", "at", "items"], [], path);
      string(purchase.id, `${path}.id`, 200);
      if (purchaseIds.has(purchase.id)) invalid(path, "duplicates a purchase id");
      purchaseIds.add(purchase.id);
      date(purchase.week, `${path}.week`);
      timestamp(purchase.at, `${path}.at`);
      const items = array(purchase.items, `${path}.items`, MAX_PANTRY_ITEMS);
      if (!items.length) invalid(path, "must contain purchased items");
      total += items.length;
      if (total > 3_000) invalid(path, "has too many purchased items");
      items.forEach((value, i) => {
        const entryPath = `${path}.items[${i}]`, entry = record(value, entryPath);
        fields(entry, ["key", "pantry"], ["cycleId"], entryPath);
        string(entry.key, `${entryPath}.key`, 500);
        if (Object.hasOwn(entry, "cycleId")) string(entry.cycleId, `${entryPath}.cycleId`, 200);
        const identity = JSON.stringify([entry.key, entry.cycleId ?? null]);
        if (!entry.key.startsWith(`${purchase.week}:`) || purchaseKeys.has(identity)) invalid(entryPath, "has an invalid or duplicate purchase cycle");
        purchaseKeys.add(identity);
        const stock = record(entry.pantry, `${entryPath}.pantry`);
        fields(stock, ["id", "name", "measure"], ["useBy", "location"], entryPath);
        string(stock.id, `${entryPath}.pantry.id`, 200);
        string(stock.name, `${entryPath}.pantry.name`, 200);
        measure(stock.measure, `${entryPath}.pantry.measure`);
        if (Object.hasOwn(stock, "useBy")) date(stock.useBy, `${entryPath}.pantry.useBy`);
        if (Object.hasOwn(stock, "location")) location(stock.location, `${entryPath}.pantry.location`);
        if (stockIds.has(stock.id)) invalid(entryPath, "duplicates a purchased pantry id");
        stockIds.add(stock.id);
      });
    });
  }
}

export function validateKitchenWrite(value: unknown): {
  revision: number;
  state: KitchenState;
} {
  const input = record(value, "body");
  fields(input, ["revision", "state"], [], "body");
  if (
    typeof input.revision !== "number" ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    input.revision >= Number.MAX_SAFE_INTEGER
  ) {
    invalid("revision", "must be a nonnegative safe integer");
  }
  validateKitchenState(input.state);
  if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_KITCHEN_BODY_BYTES) {
    invalid("body", "exceeds the kitchen storage limit");
  }
  return { revision: input.revision, state: input.state };
}
