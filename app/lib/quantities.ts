import {
  beanCanLabel, canonicalIngredient, CHICKPEA_CAN_NAME, chickpeaBatchForm, chickpeaCanSize, citrusPreparation,
  garlicForm, genericCitrusJuiceFromStock, ingredientIdentity, ingredientLabel, isGarlicCloveName,
  isLooseChickpeaStock, matchesBeanCan, pantryIdentityForMeasure, pastaFitsShape, pastaRequirementKeys, pastaShapeChoice,
} from "./ingredient-identity";
import {
  amountPattern, cleanNumber, displayQuantity, formatMeasure, GRAMS_PER_OUNCE, MILLILITERS_PER_CUP,
  parseMeasure, storedQuantity, unitAmountPattern, type ParsedMeasure,
} from "./measures";
import { mealScale } from "./kitchen-types";
import type { Recipe, RecipeIngredient } from "./recipe-types";
import type {
  ChickpeaForm,
  CitrusFruit,
  KitchenState,
  PantryDeduction,
  PantryStock,
  PlannedMeal,
  PersonalRecipeAmounts,
} from "./kitchen-types";

export {
  canonicalIngredient, CHICKPEA_CAN_NAME, chickpeaBatchForm, chickpeaCanSize, citrusPreparation,
  countedChickpeaCans, genericCitrusJuiceFromStock, grainCategory, isGarlicCloveName, isLooseChickpeaStock,
  pantryIdentityForMeasure, pastaFitsShape, pastaRequirementKeys, pastaShapeChoice,
} from "./ingredient-identity";
export { formatMeasure, parseMeasure, type ParsedMeasure } from "./measures";

export interface CitrusReview {
  fruit: CitrusFruit;
  basis: string;
  lines: Array<{ name: string; required: string; remaining: string; ingredientIndexes: number[] }>;
  status: "check" | "confirmed" | "buy" | "automatic";
  count: number | null;
  availableCount: number;
  hasUncounted: boolean;
  stockMeasureToReview?: string;
  minimumCount?: number;
  partiallyCovered?: boolean;
}

export interface ShoppingIngredientSource {
  mealId: string;
  date: string;
  ingredientIndexes: number[];
  reviewWarnings: string[];
  citrusReview?: CitrusReview;
  chickpeaReview?: ChickpeaReview;
}

export interface ChickpeaFormOptions {
  cookedMeasure: string;
  dryMeasure?: string;
  cannedMeasure?: string;
}

export interface ChickpeaReview extends ChickpeaFormOptions {
  ingredientIndex: number;
  sourceName: string;
  form: ChickpeaForm | null;
  basis: string;
  savedAmount?: string;
  useSavedAmount?: boolean;
  bareBatches: PantryStock[];
}

export const CHICKPEA_CHOICE_ROW = "choose-chickpea-form";
export interface ShoppingItem {
  key: string;
  name: string;
  measure: string;
  requiredMeasure: string;
  pantryMeasure: string;
  needsReview: boolean;
  checkPastaShape?: boolean;
  preparationNote?: string;
  notes: string[];
  recipeTitles: string[];
  mealDates: string[];
  sources: ShoppingIngredientSource[];
}

const garlicBulbNote = "Count the cloves in your garlic bulb before buying more. In Pantry, edit that batch to “garlic cloves” and enter the number you counted.";

const wholeGarlicLabel = /^(?:fresh |whole )?(?:garlic (?:bulbs?|heads?)|(?:bulbs?|heads?) (?:of )?garlic)$/i;

/** A bulb is one whole head. Its number of cloves is still unknown. */
export function countedGarlicBulbs(line: string): RecipeIngredient | null {
  if (!/garlic/i.test(line)) return null;
  const match = line.trim().replace(/\s+/g, " ").match(numberAndName);
  if (!match || !wholeGarlicLabel.test(match[2])) return null;
  const count = parseMeasure(match[1]);
  if (!count || count.quantity > 1_000_000_000) return null;
  return { name: "garlic", measure: match[1] + (count.quantity === 1 ? " head" : " heads") };
}

function wholeGarlicBulb(stock: PantryStock): boolean {
  if (!/garlic/i.test(stock.name)) return false;
  const name = stock.name.trim().toLowerCase().replace(/\s+/g, " ");
  const unit = stock.measure.trim().match(/^([\s\S]+?)\s+(?:bulbs?|heads?)$/i);
  const count = unit && parseMeasure(unit[1]);
  if (count && count.quantity === 0) return false;
  if (wholeGarlicLabel.test(name)) return true;
  if (!stock.measure.trim()) {
    const embedded = countedGarlicBulbs(name);
    if (embedded) return Number(parseMeasure(embedded.measure)?.quantity) > 0;
  }
  return /^(?:fresh |whole )?garlic$/.test(name) && count?.dimension === "count" && count.quantity > 0;
}

/** Discovery includes batches a cook can identify without assigning them an amount. */
export function chickpeaChoiceStock(options: ChickpeaFormOptions, stock: string | Pick<PantryStock, "name" | "measure">): boolean {
  if (isLooseChickpeaStock(stock)) {
    const form = chickpeaBatchForm(typeof stock === "string" ? stock : stock.name);
    return form !== "dry" || options.dryMeasure !== undefined;
  }
  return options.cannedMeasure !== undefined && chickpeaCanSize(stock) !== null;
}

/** Use the available named shapes for specific lines before spending them on flexible ones. */
function pastaAllocationOrder(key: string): number {
  if (key === "pasta" || key === "cooked pasta") return 2;
  return key === "small pasta" || key === "cooked small pasta" ? 1 : 0;
}

/** Zesting uses the fruit for dinner while keeping it available for juice. */
export function measuredBatchUse(deduction: PantryDeduction): number {
  const before = parseStockMeasure(deduction.name ?? "", deduction.before), after = parseStockMeasure(deduction.name ?? "", deduction.after);
  if (!before || !after) return 0;
  return Math.max(0, before.quantity - after.quantity) + Math.max(0, (deduction.zestedAfter ?? 0) - (deduction.zestedBefore ?? 0));
}

/** Index one inventory for repeated previews, retaining preparation warnings and original row order. */
export function createPantryIngredientSelector(pantry: readonly PantryStock[]): (names: readonly string[]) => PantryStock[] {
  const byBase = new Map<string, Array<{ stock: PantryStock; index: number }>>();
  pantry.forEach((stock, index) => {
    const { base } = ingredientIdentity(stock.name);
    const generic = genericCitrusJuiceFromStock(stock.name);
    const keys = [base, ...pastaRequirementKeys(base), `exact:${base}`];
    if (wholeGarlicBulb(stock)) keys.push("garlic");
    if (isLooseChickpeaStock(stock)) {
      keys.push("chickpea-form-option");
      if (chickpeaBatchForm(stock.name) !== "dry") keys.push("cooked-chickpea-option");
    } else if (chickpeaCanSize(stock)) keys.push("canned-chickpea-option");
    if (generic) keys.push(generic);
    const beans = beanCanLabel(stock.name);
    if (beans && (beans.canned || parseMeasure(stock.measure)?.dimension === "count:can")) keys.push(`bean-can:${beans.variety}`);
    for (const key of new Set(keys)) {
      const entries = byBase.get(key) ?? [];
      entries.push({ stock, index });
      byBase.set(key, entries);
    }
  });
  return names => {
    const bases = new Set(names.map(name => ingredientIdentity(name).base));
    for (const name of names) {
      const options = chickpeaFormOptions(name);
      if (options?.dryMeasure) bases.add("chickpea-form-option");
      if (options?.cannedMeasure) { bases.add("cooked-chickpea-option"); bases.add("canned-chickpea-option"); }
      const citrus = citrusPreparation(name);
      if (citrus) bases.add(citrus.fruit);
      const beans = beanCanLabel(name);
      if (beans) bases.add(`bean-can:${beans.variety}`);
      for (const broader of pastaRequirementKeys(ingredientIdentity(name).base)) bases.add(`exact:${broader}`);
    }
    const rows = [...bases].flatMap(base => byBase.get(base) ?? []);
    return [...new Map(rows.map(row => [row.index, row])).values()]
      .sort((a, b) => a.index - b.index).map(entry => entry.stock);
  };
}

function preparationNotes(name: string, pantry: PantryStock[], date: string): string[] {
  const required = ingredientIdentity(name);
  const different = pantry.filter((stock) => {
    const available = ingredientIdentity(stock.name);
    return (available.base === required.base || pastaFitsShape(required.base, available.base))
      && available.preparation !== required.preparation
      && pantryStockEligibility(stock, date).eligible;
  });
  return different.length ? [`Pantry has ${[...new Set(different.map((stock) => stock.name))].join(", ")}; dinner needs ${name}. Cooked and uncooked amounts are kept separate. Review preparation; no automatic conversion is applied.`] : [];
}

/** A broad Pantry label can hide the right shape. Leave its quantity available until it is identified. */
function pastaShapeNote(requirement: Requirement, pantry: PantryStock[], date: string): string | undefined {
  const broader = pastaRequirementKeys(requirement.identity);
  if (!broader.length) return;
  const batch = pantry.find(stock => broader.includes(canonicalIngredient(stock.name)) && pantryStockEligibility(stock, date).eligible);
  if (batch) return `Check the shape of your ${batch.name} before buying ${requirement.name}. If it fits, update its name in Pantry.`;
}

/** In older batches the food name can carry the unit: "garlic cloves" · "3". */
export function parseStockMeasure(name: string, measure: string): ParsedMeasure | null {
  const parsed = parseMeasure(measure);
  return parsed?.dimension === "count" && isGarlicCloveName(name)
    ? { quantity: parsed.quantity, unit: "clove", dimension: "count:clove" } : parsed;
}

/** Derived only: package counts stay separate, and notes are never guessed quantities. */
export function pantryAmountDetails(measure: string, name = ""): { kind: "known" | "unknown" | "empty"; parsed: ParsedMeasure | null; explanation: string } {
  const parsed = parseStockMeasure(name, measure);
  if (!parsed) return { kind: "unknown", parsed: null,
    explanation: `${measure.trim() ? `Pantry amount “${measure.trim()}” is unknown` : "Pantry amount is missing"}; enter a measured amount, such as 200 g or 2 cans, before any quantity can be deducted.` };
  if (parsed.quantity === 0) return { kind: "empty", parsed,
    explanation: "Pantry amount is zero; empty stock is excluded. Update the amount if stock has been replenished." };
  const packageCount = ["can", "packet", "jar", "bottle"].includes(parsed.unit);
  return { kind: "known", parsed, explanation: packageCount
    ? `Known package count (${formatMeasure(parsed.quantity, parsed.unit)}); only matching ${parsed.unit} counts can be compared. Package contents are not converted to weight, volume or other counts.`
    : `Known amount (${formatMeasure(parsed.quantity, parsed.unit)}); only compatible ${parsed.dimension === "count" || parsed.dimension.startsWith("count:") ? `${parsed.unit} counts` : parsed.dimension} can be compared.` };
}

/** Eligibility permits name matching, not quantity coverage. Use-by dates are inclusive. */
export function pantryStockEligibility(stock: PantryStock, date: string): { eligible: boolean; reason: string | null } {
  const amount = pantryAmountDetails(stock.measure, stock.name);
  if (amount.kind === "empty") return { eligible: false, reason: amount.explanation };
  if (stock.useBy && stock.useBy < date) return { eligible: false,
    reason: `Stock dated ${stock.useBy} is past its entered use-by date for ${date}; excluded. Check the entered date or use other stock.` };
  return { eligible: true, reason: null };
}

const chickpeaAlternative = new RegExp(`^(${unitAmountPattern})\\s+(?:of\\s+)?dry\\s+or\\s+(${unitAmountPattern})\\s+(?:of\\s+)?cooked\\s+chickpeas?$`, "i");
const cookedOrCannedChickpeas = new RegExp(`^(${amountPattern}\\s*cups?) cooked chickpeas(?: \\(garbanzo beans\\))?, drained or (${amountPattern}\\s*cans?) \\(15 (?:ounces?|oz\\.?)\\) chickpeas, rinsed and drained$`, "i");

/** Each form carries the measure written in this recipe, including the specified can size. */
export function chickpeaFormOptions(name: string): ChickpeaFormOptions | null {
  if (!/chickpea/i.test(name)) return null;
  const text = name.trim().replace(/\s+/g, " ");
  const canned = text.match(cookedOrCannedChickpeas);
  if (canned) {
    const cooked = parseMeasure(canned[1]), cans = parseMeasure(canned[2]);
    if (!cooked || !cans || cooked.quantity <= 0 || cans.quantity <= 0 || Math.max(cooked.quantity, cans.quantity) > 1_000_000_000) return null;
    return { cookedMeasure: canned[1], cannedMeasure: formatMeasure(cans.quantity, "can") };
  }
  const match = text.match(chickpeaAlternative);
  if (!match) return null;
  const dry = parseMeasure(match[1]), cooked = parseMeasure(match[2]);
  if (dry?.dimension !== "mass" || cooked?.dimension !== "mass" || dry.quantity <= 0 || cooked.quantity <= 0
    || Math.max(dry.quantity, cooked.quantity) > 1_000_000_000) return null;
  return { dryMeasure: planningMeasure(dry, match[1]), cookedMeasure: planningMeasure(cooked, match[2]) };
}

export function chickpeaFormMeasure(options: ChickpeaFormOptions, form: ChickpeaForm): string | undefined {
  return form === "dry" ? options.dryMeasure : form === "canned" ? options.cannedMeasure : options.cookedMeasure;
}
const equivalentsLine = new RegExp(`^((${unitAmountPattern})\\s*\\(([^()]+)\\)),?\\s+(.+)$`, "i");
const measuredFood = new RegExp(`^(${unitAmountPattern})\\s+(?:of\\s+)?(.+)$`, "i");
const packageUnit = "(?:(?:cans?|cloves?|slices?)(?=\\s+of\\s)|heads?(?!\\s+cheese\\b)|jars?|packets?|bottles?(?!\\s+gourds?\\b)|bunch(?:es)?|sprigs?|stalks?)";
const packagedFood = new RegExp(`^(${amountPattern}\\s+${packageUnit})\\s+(?:of\\s+)?(.+)$`, "i");
const bareNumber = new RegExp(`^${amountPattern}$`);
const numberAndName = new RegExp(`^(${amountPattern})\\s+(.+)$`);
const startsWithAmount = new RegExp(`^${amountPattern}(?:\\s|[a-z–—-])`, "i");
const pastaServingPrefix = new RegExp(`^${amountPattern}\\s+servings?\\s+(?:of\\s+)?(?:(?:uncooked|dry|dried|raw|cooked|fresh)\\s+)?pasta(?=\\s*\\(|\\s*$)`, "i");
const onePastaServing = /^1(?:\.0+)?\s+serving\s+(?:of\s+)?((?:uncooked|dry|dried|raw)\s+pasta)\s*\(([^()]+)\)(?:\s*(\(suggestion:\s*[^()]+\)))?$/i;

/** Equivalents belong to this source line. A different food or recipe
 * cannot borrow the relationship between its weight and its volume. */
export function pastaServingEquivalents(source: RecipeIngredient): {
  name: string; grams: number; milliliters: number; volumeLabel: string; ounceGrams?: number;
} | null {
  if (!source.name.includes("(") && !source.measure.includes("(")) return null;
  const text = `${source.measure} ${source.name}`.trim();
  const serving = text.match(onePastaServing);
  let name: string, measures: string;
  if (serving) {
    name = [serving[1], serving[3]].filter(Boolean).join(" ");
    if (serving[3] && !pastaShapeChoice(name)) return null;
    measures = serving[2];
  } else {
    const equivalent = text.match(equivalentsLine);
    if (!equivalent || !/^(?:uncooked|dry|dried|raw)\s+/i.test(equivalent[4])) return null;
    name = equivalent[4];
    const identity = canonicalIngredient(name);
    if (identity !== "pasta" && !pastaRequirementKeys(identity).includes("pasta")) return null;
    measures = `${equivalent[2]} / ${equivalent[3]}`;
  }
  let grams: number | undefined, ounceGrams: number | undefined, milliliters: number | undefined, volumeLabel = "";
  for (const label of measures.split(/(?<=[a-z.])\s*\/\s*/i)) {
    const value = parseMeasure(label);
    if (!value || value.quantity <= 0 || value.quantity > 1_000_000_000) return null;
    if (value.dimension === "volume" && milliliters === undefined) {
      milliliters = value.quantity;
      volumeLabel = label.trim();
    } else if (value.dimension === "mass" && /(?:oz|ounces?)\.?\s*$/i.test(label) && ounceGrams === undefined) {
      ounceGrams = value.quantity;
    } else if (value.dimension === "mass" && /(?:g|gr|grams?|grammes?)\.?\s*$/i.test(label) && grams === undefined) {
      grams = value.quantity;
    } else return null;
  }
  if (grams === undefined || milliliters === undefined || (ounceGrams !== undefined && Math.abs(grams - ounceGrams) > grams * 0.05)) return null;
  return { name, grams, milliliters, volumeLabel, ...(ounceGrams === undefined ? {} : { ounceGrams }) };
}

function pastaServingIngredient(serving: { name: string; grams: number }): RecipeIngredient {
  // Keep parseMeasure's full precision in the saved amount.
  return { name: serving.name, measure: `${storedQuantity(serving.grams)} g` };
}

// As in the ingredient collector, keep unsupported unit wording for review.
// A count of packages gives no weight or volume for their contents.
const unclearUnit = /^(?:fl|fluid|qts?|pts?|pints?|quarts?|gallons?|dl|cl|teacups?|dash(?:es)?|handfuls?|scoops?|spoonfuls?|packages?|bags?|blocks?|parts?|tins?|sticks?)\b|^\S+\.\s/i;
function uncertainFood(name: string): boolean {
  return /^(?:[\d¼½¾⅓⅔⅛⅜⅝⅞(+~,-]|of\b)|[(×/]\s*[\d¼½¾⅓⅔⅛⅜⅝⅞]|\b(?:to|plus|approximately|about|optional)\b|[–—]/i.test(name) || ambiguousIngredientChoice(name);
}

function planningMeasure(value: ParsedMeasure, sourceMeasure: string): string {
  // Preserve the entered unit when the six-decimal display would change stock arithmetic.
  return value.quantity === Number(displayQuantity(value.quantity)) ? formatMeasure(value.quantity, value.unit) : sourceMeasure.trim();
}

/** Move a source's explicit clove unit into the measure, keeping cooking directions. */
export function countedGarlicIngredient(ingredient: RecipeIngredient): RecipeIngredient | null {
  if (!/garlic/i.test(ingredient.name)) return null;
  const direct = garlicForm(ingredient.name);
  const measure = ingredient.measure.trim();
  const measured = direct && parseStockMeasure(ingredient.name, measure);
  if (direct && measured?.dimension === "count:clove" && measured.quantity <= 1_000_000_000) {
    const withUnit = storedQuantity(measured.quantity) + (measured.quantity === 1 ? " clove" : " cloves");
    return { name: direct.name, measure: withUnit };
  }
  const match = [measure, ingredient.name.trim()].filter(Boolean).join(" ").match(numberAndName);
  const form = match && garlicForm(match[2]);
  if (!match || !form?.cloves) return null;
  const count = parseMeasure(match[1]);
  if (!count || count.quantity > 1_000_000_000) return null;
  return { name: form.name, measure: match[1] + (count.quantity === 1 ? " clove" : " cloves") };
}

/** A planning-only copy: never rewrite the attributed source ingredient. */
export function normalizePlanningIngredient(ingredient: RecipeIngredient): RecipeIngredient {
  const original = { ...ingredient };
  const measure = ingredient.measure.trim(), name = ingredient.name.trim();
  const text = measure ? `${measure} ${name}` : name;
  const garlic = countedGarlicIngredient(ingredient);
  if (garlic) return garlic;
  if (text.length <= 200 && chickpeaFormOptions(text)) return { name: text, measure: "" };
  const serving = pastaServingEquivalents(ingredient);
  if (serving) return pastaServingIngredient(serving);
  const unresolved = () => text.length <= 200 ? { name: text, measure: "" } : { name, measure: "Check source amount" };
  if (pastaServingPrefix.test(text)) return unresolved();
  // Some collectors split before a unit ("12" / "fl oz milk") or its equivalent.
  // An ordinary separate measure and food name are already complete.
  if (measure && !bareNumber.test(measure) && !name.startsWith("(")) return original;
  // Once a misplaced unit is identified, a failed parse cannot fall back to
  // counting the leading number. Preserve the source line for manual review.
  const equivalents = text.match(equivalentsLine);
  if (equivalents) {
    const [, sourceAmount, primary, alternatives, food] = equivalents;
    if (uncertainFood(food) || sourceAmount.length > 160) return unresolved();
    // Split between measures, never at the slash inside a fraction such as 1/2.
    const labels = [primary, ...alternatives.split(/(?<=[a-z.])\s*\/\s*/i)];
    const readings = labels.map(parseMeasure);
    if (!readings.every((value): value is ParsedMeasure => value !== null && value.quantity > 0 && value.quantity <= 1_000_000_000)) return unresolved();
    const first = readings[0];
    const quantities = readings.map(value => value.quantity);
    if (readings.some(value => value.dimension !== first.dimension) || Math.max(...quantities) - Math.min(...quantities) > first.quantity * 0.05) {
      if (sourceAmount.match(/\d+(?:\.\d+)?/g)?.some(token => Number(token) > 1_000_000_000)) return unresolved();
      return { name: food, measure: sourceAmount };
    }
    const metricIndex = labels.findIndex(value => /(?:\d|\s)(?:kg|g|ml|l)\.?\s*$/i.test(value));
    const index = metricIndex >= 0 ? metricIndex : 0;
    return { name: food, measure: planningMeasure(readings[index], labels[index]) };
  }
  const explicit = text.match(packagedFood) ?? text.match(measuredFood);
  if (explicit) {
    if (uncertainFood(explicit[2])) return unresolved();
    const parsed = parseMeasure(explicit[1]);
    if (parsed && parsed.quantity <= 1_000_000_000) return { name: ingredientLabel(explicit[2]), measure: planningMeasure(parsed, explicit[1]) };
    return unresolved();
  }
  const count = text.match(numberAndName);
  if (count && (unclearUnit.test(count[2]) || /^(?:\(\s*[\d¼½¾⅓⅔⅛⅜⅝⅞]|[–—×+]|x\s+\d|(?:to|or|about|approximately)\b)/i.test(count[2]))) return unresolved();
  if (count && /^(?:head cheese|bottle gourds?|egg (?:whites?|yolks?))\b/i.test(count[2])) {
    return { name: count[2], measure: count[1] };
  }
  if (measure) return original;
  // Anything parenthesized or expressed as a range/alternative needs review.
  if (/[()–—]|\d\s*-\s*\d|\b(?:to|or|and|of|approximately|about)\b/i.test(text)) return original;
  const leading = text.match(new RegExp(`^(${amountPattern})(?:\\s*([a-zA-Z]+))?\\s+(.+)$`));
  if (!leading) return original;
  const parsed = parseMeasure(`${leading[1]} ${leading[2] ?? ""}`);
  if (parsed) return { name: ingredientLabel(leading[3]), measure: formatMeasure(parsed.quantity, parsed.unit) };
  // Keep multiword foods together in counts like "3 green onions" and "1 bell pepper".
  if (count && ["spring onion", "bell pepper"].includes(canonicalIngredient(count[2])) && parseMeasure(count[1])) {
    return { name: count[2], measure: count[1] };
  }
  return original;
}

/** Recover pasta wording and embedded amounts from older snapshots. The saved
 * recipe stays intact and a cook's own measured amount still takes precedence. */
export function mealPlanningIngredients(meal: PlannedMeal): RecipeIngredient[] | undefined {
  const sourceIngredients = meal.recipe?.ingredients;
  if (!sourceIngredients) return meal.planningIngredients;
  return (meal.planningIngredients ?? sourceIngredients).map((line, index) => {
    const source = sourceIngredients[index];
    if (!source) return line;
    const garlic = countedGarlicIngredient(source);
    if (garlic && (line.name === source.name || canonicalIngredient(line.name) === "garlic")) {
      const personal = meal.personalAmountIndices?.includes(index);
      const saved = line.measure && line.measure !== source.measure && line.measure !== garlic.measure;
      return { name: garlic.name, measure: personal || saved ? line.measure : garlic.measure };
    }
    if (!/pasta|chickpea|\b(?:uncooked|dry|dried|raw)\b/i.test(source.name)) return line;
    const chickpeas = chickpeaLine(meal, index);
    if (chickpeas) {
      const { choice, baselineMeasure } = chickpeas;
      return choice ? { name: choice.form === "canned" ? CHICKPEA_CAN_NAME : `${choice.form} chickpeas`, measure: baselineMeasure }
        : { name: `${source.measure} ${source.name}`.trim(), measure: "" };
    }
    if (line.name === "pasta" && /\bany\s+small\s+pasta\b/i.test(source.name)) {
      const sourceName = normalizePlanningIngredient(source).name;
      return canonicalIngredient(sourceName) === "small pasta" ? { ...line, name: sourceName } : line;
    }
    // Failed parses used to keep the amount and food together, sometimes
    // after joining an imported split measure back onto the name.
    const originalText = `${source.measure} ${source.name}`.trim();
    const serving = pastaServingEquivalents(source);
    if ((serving || pastaServingPrefix.test(originalText))
      && (line.name === source.name || line.name === originalText || line.name === serving?.name)) {
      const planned = serving ? pastaServingIngredient(serving) : normalizePlanningIngredient(source);
      // Old imports kept mixed dimensions as an unparsed string before the food name.
      const oldSourceAmount = !parseMeasure(line.measure) && originalText.startsWith(`${line.measure.trim()} `);
      const savedAmount = meal.personalAmountIndices?.includes(index) || line.measure && line.measure !== source.measure && !oldSourceAmount;
      return { name: planned.name, measure: savedAmount ? line.measure : planned.measure };
    }
    if ((line.name !== source.name && line.name !== originalText) || !startsWithAmount.test(originalText)) return line;
    const parsed = normalizePlanningIngredient(source);
    if (parsed.name === line.name || !pastaShapeChoice(parsed.name)) return line;
    const savedAmount = line.measure && (line.measure !== source.measure || meal.personalAmountIndices?.includes(index));
    return { name: parsed.name, measure: savedAmount ? line.measure : parsed.measure };
  });
}

/** Blank means inherit; saved personal quantities must be measurable and positive. */
export function personalAmountInputProblem(value: string): string {
  if (!value.trim()) return "";
  const parsed = parseMeasure(value);
  return value.length <= 160 && parsed && parsed.quantity > 0 && parsed.quantity <= 1_000_000_000
    ? "" : "Enter a positive measured amount, such as 300 g, 1 cup, or 2.";
}

export function personalAmountsMatch(recipe: Recipe, amounts: PersonalRecipeAmounts | undefined, contentHash: string | undefined): boolean {
  return Boolean(amounts && contentHash && amounts.contentHash === contentHash
    && amounts.referenceServings === (recipe.servings ?? null)
    && amounts.amounts.every(item => recipe.ingredients[item.ingredientIndex]?.name === item.originalName));
}

/** Shared by selection and every stock preview. Only the planning copy changes. */
export function applyPersonalRecipeAmounts(meal: PlannedMeal, amounts: PersonalRecipeAmounts | undefined, contentHash: string | undefined): PlannedMeal {
  if (!meal.recipe || !amounts || !personalAmountsMatch(meal.recipe, amounts, contentHash)) return meal;
  const ingredients = meal.recipe.ingredients.map(normalizePlanningIngredient);
  for (const item of amounts.amounts) ingredients[item.ingredientIndex].measure = item.measure;
  return { ...meal, planningIngredients: ingredients, personalAmountIndices: amounts.amounts.map(item => item.ingredientIndex) };
}

function chickpeaLine(meal: PlannedMeal, index: number) {
  const source = meal.recipe?.ingredients?.[index];
  if (!source || !/chickpea/i.test(source.name)) return null;
  const options = chickpeaFormOptions(`${source.measure} ${source.name}`.trim());
  if (!options) return null;
  const choice = meal.chickpeaChoices?.find(value => value.ingredientIndex === index && value.sourceName === source.name
    && chickpeaFormMeasure(options, value.form) !== undefined);
  const personalMeasure = meal.personalAmountIndices?.includes(index) ? meal.planningIngredients?.[index]?.measure : undefined;
  const baselineMeasure = choice?.useSavedAmount && personalMeasure ? personalMeasure
    : choice ? chickpeaFormMeasure(options, choice.form)! : "";
  return { source, options, choice, personalMeasure, baselineMeasure };
}

function scaledMeasure(measure: string, scale: number): string {
  const parsed = parseMeasure(measure);
  return parsed ? formatMeasure(parsed.quantity * scale, parsed.unit) : measure;
}

/** A choice dialog reviews one saved dinner. Pantry changes can refresh its stock independently. */
export function dinnerChickpeaReviews(meal: PlannedMeal): ChickpeaReview[] {
  let basis = "";
  return (meal.recipe?.ingredients ?? []).flatMap((_, ingredientIndex) => {
    const line = chickpeaLine(meal, ingredientIndex);
    if (!line) return [];
    if (!basis) {
      const snapshot = JSON.stringify([meal.id, meal.date, meal.title, meal.recipe, meal.baseServings, meal.servings, meal.batches, meal.status,
        meal.locked, meal.planningIngredients, meal.personalAmountIndices, meal.ingredientOverrides, meal.chickpeaChoices, meal.citrusChoices]);
      let hash = 2166136261;
      for (let index = 0; index < snapshot.length; index++) hash = Math.imul(hash ^ snapshot.charCodeAt(index), 16777619);
      basis = `chickpeas-${snapshot.length}-${(hash >>> 0).toString(16)}`;
    }
    const scale = mealScale(meal);
    const savedAmount = meal.ingredientOverrides[String(ingredientIndex)]?.trim() || (line.personalMeasure && scaledMeasure(line.personalMeasure, scale));
    return [{ ingredientIndex, sourceName: line.source.name, form: line.choice?.form ?? null,
      cookedMeasure: line.options.cannedMeasure
        ? formatMeasure(parseMeasure(line.options.cookedMeasure)!.quantity * scale / MILLILITERS_PER_CUP, "cup")
        : scaledMeasure(line.options.cookedMeasure, scale),
      ...(line.options.dryMeasure ? { dryMeasure: scaledMeasure(line.options.dryMeasure, scale) } : {}),
      ...(line.options.cannedMeasure ? { cannedMeasure: scaledMeasure(line.options.cannedMeasure, scale) } : {}),
      basis: `${basis}-${ingredientIndex}`, ...(savedAmount ? { savedAmount } : {}),
      ...(savedAmount && line.choice?.useSavedAmount ? { useSavedAmount: true } : {}), bareBatches: [] }];
  });
}

export function chickpeaOptionText(options: ChickpeaFormOptions): string {
  return options.cannedMeasure ? `${options.cookedMeasure} cooked or ${options.cannedMeasure} (15 oz)`
    : `${options.dryMeasure} dry or ${options.cookedMeasure} cooked`;
}

export function chickpeaPrepText(options: ChickpeaFormOptions, form: ChickpeaForm | null): string | undefined {
  if (!options.cannedMeasure) return;
  if (form === "canned") return "Rinse and drain the canned chickpeas.";
  if (form === "cooked") return "Drain the cooked chickpeas.";
  return "Drain cooked chickpeas. If using canned chickpeas, rinse and drain them.";
}

function chickpeaChoiceNote(review: ChickpeaReview): string {
  return review.cannedMeasure ? "Choose cooked chickpeas or 15 oz cans for this dinner." : "Choose dry or cooked chickpeas for this dinner.";
}

export function mealAmountBasis(meal: PlannedMeal, index: number): "saved_override" | "personal_scaled" | "source_scaled" {
  const line = chickpeaLine(meal, index);
  if (line && !line.choice?.useSavedAmount) return "source_scaled";
  if (line && !meal.ingredientOverrides[index]?.trim()) return line.personalMeasure ? "personal_scaled" : "source_scaled";
  return Object.hasOwn(meal.ingredientOverrides, String(index)) ? "saved_override"
    : meal.personalAmountIndices?.includes(index) ? "personal_scaled" : "source_scaled";
}

export function mealAmountLabel(meal: PlannedMeal, index: number): string {
  const basis = mealAmountBasis(meal, index);
  return basis === "saved_override" ? "Dinner override" : basis === "personal_scaled" ? "Personal amount · scaled for this dinner" : "Scaled from source";
}

interface Requirement {
  identity: string;
  name: string;
  parsed: ParsedMeasure | null;
  raw: string;
  quantity: number;
  occurrences: number;
  scales: number[];
  descriptions: string[];
  recipeTitles: Set<string>;
  ingredientIndexes: Map<PlannedMeal, Set<number>>;
  needsReview: boolean;
  pastaMeasures?: NonNullable<ReturnType<typeof pastaServingEquivalents>>;
  chickpeaReview?: ChickpeaReview;
}

function requirementsFor(meals: PlannedMeal[], forShopping = false): Requirement[] {
  const groups = new Map<string, Requirement>();
  for (const meal of meals) {
    if (meal.status === "cooked") continue;
    const title = meal.title || meal.recipe?.title || "Untitled meal";
    const requestedScale = mealScale(meal);
    const validScale = Number.isFinite(requestedScale) && requestedScale > 0;
    const scale = validScale ? requestedScale : 1;
    const ingredients = mealPlanningIngredients(meal) ?? [{ name: `Ingredients for ${title}`, measure: "Recipe ingredients unavailable" }];
    const chickpeaReviews = dinnerChickpeaReviews(meal);
    for (const [index, ingredient] of ingredients.entries()) {
      const chickpeaReview = chickpeaReviews.find(review => review.ingredientIndex === index);
      const pending = chickpeaReview?.form === null;
      const name = pending ? "Chickpeas" : ingredient.name.trim() || "Unnamed ingredient";
      const preparation = citrusPreparation(name);
      let identity = preparation?.counted ? `${preparation.fruit} ${preparation.part}` : canonicalIngredient(name);
      if (chickpeaReview) identity = pending ? JSON.stringify([CHICKPEA_CHOICE_ROW, meal.id, index, chickpeaReview.sourceName]) : name;
      const basis = mealAmountBasis(meal, index);
      const overridden = basis === "saved_override";
      const raw = (overridden ? meal.ingredientOverrides[String(index)] : ingredient.measure).trim();
      // An override is the final amount for this particular planned meal.
      const effectiveScale = overridden ? 1 : scale;
      const parsed = plannedIngredientMeasure(meal, index, ingredient);
      const quantity = parsed ? cleanNumber(parsed.quantity * effectiveScale) : 0;
      if (parsed && quantity === 0) continue;
      const pastaMeasures = parsed?.dimension === "mass" ? sourcePastaEquivalentsForMeal(meal, index, ingredient) ?? undefined : undefined;
      const groupKey = requirementKey({ identity, name, parsed, raw, pastaMeasures }, forShopping);
      let group = groups.get(groupKey);
      if (!group) {
        group = { identity, name, parsed, raw, pastaMeasures, chickpeaReview, quantity: 0, occurrences: 0, scales: [], descriptions: [], recipeTitles: new Set(), ingredientIndexes: new Map(), needsReview: !parsed || (!overridden && !validScale) };
        groups.set(groupKey, group);
      }
      group.pastaMeasures ??= pastaMeasures;
      group.quantity = cleanNumber(group.quantity + quantity);
      group.occurrences += 1;
      group.scales.push(effectiveScale);
      group.recipeTitles.add(title);
      const indexes = group.ingredientIndexes.get(meal) ?? new Set<number>();
      // A legacy dinner without its recipe contributes a placeholder row, but has no editable line.
      if (meal.recipe?.ingredients?.[index]) indexes.add(index);
      group.ingredientIndexes.set(meal, indexes);
      group.needsReview ||= !overridden && !validScale;
      const description = raw || (startsWithAmount.test(name) ? "check source amount" : "amount missing");
      group.descriptions.push(pending ? `${title} (${meal.date}): ${chickpeaOptionText(chickpeaReview)} chickpeas.`
        : `${title} (${meal.date}): ${description}${overridden ? " (custom amount for this meal)" : `${basis === "personal_scaled" ? " (personal amount)" : ""} × ${displayQuantity(effectiveScale)}`}${!overridden && !validScale ? " (invalid portions; check amount)" : ""}`);
      if (pastaMeasures) {
        const labels = [formatMeasure(pastaMeasures.grams, "g"), pastaMeasures.volumeLabel];
        if (pastaMeasures.ounceGrams) labels.push(`${displayQuantity(pastaMeasures.ounceGrams / GRAMS_PER_OUNCE)} oz`);
        group.descriptions.push(`${title} lists ${labels.join(" / ")} as equivalent measures of its dry pasta.`);
      }
    }
  }
  return [...groups.values()].sort((a, b) => a.identity.localeCompare(b.identity) || (a.parsed?.dimension ?? a.raw).localeCompare(b.parsed?.dimension ?? b.raw));
}

/** Ambiguous ingredient choices need review even when their amount is numeric.
 * Older snapshots deliberately retain their original calculation behavior. */
export function plannedIngredientMeasure(meal: PlannedMeal, index: number, ingredient: RecipeIngredient): ParsedMeasure | null {
  const chickpeas = chickpeaLine(meal, index);
  if (chickpeas) {
    if (!chickpeas.choice) return null;
    const override = chickpeas.choice.useSavedAmount && meal.ingredientOverrides[index]?.trim();
    const parsed = parseMeasure(override || chickpeas.baselineMeasure);
    if (chickpeas.choice.form === "canned" && parsed?.dimension !== "count:can") return null;
    if (chickpeas.choice.form === "cooked" && chickpeas.options.cannedMeasure && parsed?.dimension === "count:can") return null;
    return parsed;
  }
  const overridden = mealAmountBasis(meal, index) === "saved_override";
  if (meal.planningIngredients && !overridden && ambiguousIngredientChoice(ingredient.name)) return null;
  const embedded = !overridden && !ingredient.measure.trim() ? citrusPreparation(ingredient.name)?.fruitCount : null;
  return embedded ? { quantity: embedded, dimension: "count", unit: "count" }
    : parseStockMeasure(meal.recipe?.ingredients?.[index]?.name ?? ingredient.name, overridden ? meal.ingredientOverrides[String(index)] : ingredient.measure);
}

function ambiguousIngredientChoice(name: string): boolean {
  if (!/\b(?:or|and)\b/i.test(name)) return false;
  // Recognized preparation sequences ("cooked and cooled rice", "beans,
  // rinsed and drained") describe one ingredient.
  return /\b(?:or|and)\b/.test(canonicalIngredient(name)) && !beanCanLabel(name);
}

function uniquePantry(pantry: PantryStock[]): PantryStock[] {
  return [...new Map(pantry.map((stock) => [stock.id, stock])).values()];
}

export function pantryStockMatches(requiredName: string, requiredDimension: string | undefined,
  stock: Pick<PantryStock, "name" | "measure"> | string, requiredKey = canonicalIngredient(requiredName)): boolean {
  const stockName = typeof stock === "string" ? stock : stock.name;
  const key = canonicalIngredient(stockName);
  if (key === requiredKey) {
    if (!/bean|chickpea/i.test(stockName)) return true;
    // Bare and explicitly dry beans share a staple identity. A can measure
    // on a bare label supplies the otherwise missing preparation evidence.
    const available = beanCanLabel(stockName), required = beanCanLabel(requiredName);
    const stockInCans = typeof stock !== "string" && parseMeasure(stock.measure)?.dimension === "count:can";
    if (requiredDimension === "count:can" && required) return Boolean(available && (available.canned || available.drained || stockInCans));
    return !(stockInCans && available && !available.canned && !available.drained && !required);
  }
  return pastaFitsShape(requiredKey, key) || matchesBeanCan(requiredName, requiredDimension, stock)
    || (requiredKey.endsWith(" juice") && genericCitrusJuiceFromStock(stockName) === requiredKey);
}

function matchingStock(requirement: Requirement, pantry: PantryStock[]) {
  if (requirement.chickpeaReview) {
    const form = requirement.chickpeaReview.form;
    return pantry.filter(stock => form === "canned" ? chickpeaCanSize(stock) === "15 oz"
      : form && isLooseChickpeaStock(stock) && chickpeaBatchForm(stock.name) === form)
      .map(stock => ({ stock, ...pantryAmountDetails(stock.measure) }));
  }
  if (citrusPreparation(requirement.name)?.counted && requirement.parsed?.dimension === "count") return [];
  return pantry.filter(stock => pantryStockMatches(requirement.name, requirement.parsed?.dimension, stock, requirement.identity))
    .map(stock => ({ stock, ...pantryAmountDetails(stock.measure, stock.name) }));
}

function unidentifiedChickpeaBatches(pantry: PantryStock[], date: string, review: ChickpeaReview, dimension?: string): PantryStock[] {
  return pantry.filter(batch => {
    if (!pantryStockEligibility(batch, date).eligible) return false;
    if (review.form === "canned") {
      const size = chickpeaCanSize(batch);
      return size === "unspecified" || size === "15 oz" && parseMeasure(batch.measure)?.dimension !== "count:can";
    }
    return chickpeaBatchForm(batch.name) === "unidentified" && isLooseChickpeaStock(batch)
      && parseMeasure(batch.measure)?.dimension === (dimension ?? (review.cannedMeasure ? "volume" : "mass"));
  });
}

const weightOunces = /(?:oz|ounces?)\.?\s*$/i;

/** Required units per physical stock unit for this recipe line only. */
function stockCreditFactor(requirement: Requirement, parsed: ParsedMeasure, stockMeasure: string): number | null {
  const measures = requirement.pastaMeasures;
  if (measures) {
    if (parsed.dimension === "volume") return measures.grams / measures.milliliters;
    if (parsed.dimension === "mass" && measures.ounceGrams && weightOunces.test(stockMeasure)) return measures.grams / measures.ounceGrams;
  }
  return parsed.dimension === requirement.parsed?.dimension ? 1 : null;
}

export function formatPantryBalance(balance: number, parsed: ParsedMeasure, stockMeasure: string, key: string, preservePrecision = false): string {
  // Retain an ounce-labelled pasta batch across dinners: recipe authors can
  // give a rounded ounce equivalent alongside a more precise gram amount.
  if (parsed.dimension === "mass" && weightOunces.test(stockMeasure) && (key === "pasta" || pastaFitsShape("pasta", key))) {
    const ounces = balance / GRAMS_PER_OUNCE;
    const measure = `${storedQuantity(ounces)} oz`;
    // Undo adds deltas in grams. Nine decimal places in ounces can still
    // lose a gram digit and make an unchanged purchase look edited.
    if (preservePrecision && parseMeasure(measure)?.quantity !== balance) {
      return `${ounces.toFixed(12).replace(/\.?0+$/, "")} oz`;
    }
    return measure;
  }
  if (parsed.dimension === "count" && /^(?:lemon|lime|orange)$/.test(key)) return storedQuantity(balance);
  return formatMeasure(balance, parsed.unit, preservePrecision ? storedQuantity : displayQuantity);
}

function pantryComparisonNotes(requirement: Requirement, pantry: PantryStock[], date: string, remainingStock = pantry): string[] {
  // Two unparsed amounts are not comparable just because both dimensions are absent.
  if (!requirement.parsed) return [];
  const notes: string[] = [];
  const needsCloves = requirement.identity === "garlic" && requirement.parsed.dimension === "count:clove";
  if (needsCloves && remainingStock.some(stock => wholeGarlicBulb(stock) && pantryStockEligibility(stock, date).eligible)) {
    notes.push(garlicBulbNote);
  }
  for (const match of matchingStock(requirement, pantry)) {
    if (!pantryStockEligibility(match.stock, date).eligible) continue;
    if (needsCloves && wholeGarlicBulb(match.stock)) continue;
    if (!match.parsed) notes.push(`${requirement.name}: ${match.explanation}`);
    else if (stockCreditFactor(requirement, match.parsed, match.stock.measure) === null) {
      const scope = requirement.ingredientIndexes.size > 1 ? " across these dinners" : "";
      const correction = requirement.chickpeaReview?.form === "canned" ? "Enter the number of 15 oz cans in Pantry."
        : `Measure pantry stock in ${requirement.parsed.unit} or enter a reviewed dinner amount in matching units; no automatic conversion is applied.`;
      notes.push(`${requirement.name}: pantry amount “${match.stock.measure}” cannot be compared with the required ${formatMeasure(requirement.quantity, requirement.parsed.unit)}${scope}. ${correction}`);
    }
  }
  return [...new Set(notes)];
}

export interface ResolvedMealIngredient {
  name: string;
  measure: string;
  alternativeMeasure?: string;
  needsReview: boolean;
  needsChickpeaChoice?: true;
  preparationNote?: string;
}

export function ingredientMeasureText(ingredient: Pick<ResolvedMealIngredient, "measure" | "alternativeMeasure">): string {
  return ingredient.alternativeMeasure ? `${ingredient.measure} or ${ingredient.alternativeMeasure}` : ingredient.measure;
}

/** Use only the equivalence for this original recipe line, while its amount still comes from the source. */
function sourcePastaEquivalentsForMeal(meal: PlannedMeal, index: number, ingredient: RecipeIngredient) {
  const source = meal.recipe?.ingredients?.[index];
  if (!source || mealAmountBasis(meal, index) !== "source_scaled") return null;
  const equivalents = pastaServingEquivalents(source);
  if (!equivalents || equivalents.name !== ingredient.name) return null;
  const measure = parseMeasure(ingredient.measure);
  return measure?.dimension === "mass" && measure.quantity === equivalents.grams ? equivalents : null;
}

/** One source batch for an unplanned cook or the recipe's completeness indicator. */
export function sourceCookingIngredient(source: RecipeIngredient): ResolvedMealIngredient {
  const chickpeas = chickpeaFormOptions(`${source.measure} ${source.name}`.trim());
  if (chickpeas) return { name: "Chickpeas", measure: chickpeaOptionText(chickpeas), needsReview: true, needsChickpeaChoice: true,
    ...(chickpeas.cannedMeasure ? { preparationNote: chickpeaPrepText(chickpeas, null) } : {}) };
  const ingredient = normalizePlanningIngredient(source);
  const embedded = !ingredient.measure.trim() && citrusPreparation(ingredient.name)?.fruitCount;
  const equivalents = pastaServingEquivalents(source);
  return { ...ingredient, ...(equivalents ? { alternativeMeasure: equivalents.volumeLabel } : {}),
    needsReview: (!embedded && !parseMeasure(ingredient.measure)) || ambiguousIngredientChoice(ingredient.name) };
}

/** The same final amounts are used in details, cooking and quantity allocation. */
export function resolvedMealIngredients(meal: PlannedMeal): ResolvedMealIngredient[] {
  const reviews = dinnerChickpeaReviews(meal);
  return (mealPlanningIngredients(meal) ?? []).map((ingredient, index) => {
    const review = reviews.find(item => item.ingredientIndex === index);
    const preparationNote = review && chickpeaPrepText(review, review.form);
    if (review?.form === null) return { name: "Chickpeas", measure: chickpeaOptionText(review), needsReview: true, needsChickpeaChoice: true,
      ...(preparationNote ? { preparationNote } : {}) };
    const overridden = mealAmountBasis(meal, index) === "saved_override";
    const parsed = plannedIngredientMeasure(meal, index, ingredient);
    const scale = overridden ? 1 : mealScale(meal);
    const validScale = Number.isFinite(scale) && scale > 0;
    const equivalents = validScale && sourcePastaEquivalentsForMeal(meal, index, ingredient);
    return { name: ingredient.name,
      ...(preparationNote ? { preparationNote } : {}),
      measure: parsed && validScale ? formatMeasure(parsed.quantity * scale, parsed.unit) : overridden ? meal.ingredientOverrides[String(index)] : ingredient.measure,
      ...(equivalents ? { alternativeMeasure: scale === 1 ? equivalents.volumeLabel : formatMeasure(equivalents.milliliters * scale, "ml") } : {}),
      needsReview: !parsed || !validScale };
  });
}

export interface MealStockAllocation {
  mealId: string;
  date: string;
  pantry: PantryStock[];
  deductions: PantryDeduction[];
  notes: string[];
  /** Fractions of required amounts, averaged across ingredient requirements. */
  coverage: number;
  useSoonCoverage: number;
  citrusReviews: CitrusReview[];
  chickpeaReviews: ChickpeaReview[];
  ingredientIdentities: string[];
  coveredByGroup: Map<string, number>;
  coveredForShopping: Map<string, number>;
}

export interface MealReadiness {
  personalAmountsApplied?: boolean;
  citrusReviews?: CitrusReview[];
  chickpeaReviews?: ChickpeaReview[];
  coveredCount: number;
  partialCount: number;
  missingCount: number;
  reviewCount: number;
  coverage: number;
  useSoonCoverage: number;
  shopping: Array<Pick<ShoppingItem, "name" | "measure" | "needsReview" | "preparationNote" | "notes"> & { citrusReview?: CitrusReview; chickpeaReview?: ChickpeaReview }>;
}

export function mealReadiness(meal: PlannedMeal, pantry: PantryStock[], today = currentLocalDate()): MealReadiness {
  const allocation = allocateMealStock(meal, pantry, today);
  const stock = uniquePantry(pantry);
  const stockDate = meal.date > today ? meal.date : today;
  const summary = { coveredCount: 0, partialCount: 0, missingCount: 0, reviewCount: 0 };
  for (const requirement of requirementsFor([meal])) {
    const covered = allocation.coveredByGroup.get(requirementKey(requirement)) ?? 0;
    const citrus = reviewForRequirement(allocation, requirement, meal);
    if (!requirement.parsed && covered > 0 && citrus?.status === "confirmed") summary.coveredCount++;
    else if (!requirement.parsed || requirement.needsReview) summary.reviewCount++;
    else if (covered >= requirement.quantity) summary.coveredCount++;
    else if (citrus?.status === "check" || pastaShapeNote(requirement, allocation.pantry, stockDate)
      || pantryComparisonNotes(requirement, stock, stockDate).length) summary.reviewCount++;
    else if (covered > 0) summary.partialCount++;
    else summary.missingCount++;
  }
  return { ...summary, ...(allocation.citrusReviews.length ? { citrusReviews: allocation.citrusReviews } : {}), coverage: allocation.coverage, useSoonCoverage: allocation.useSoonCoverage,
    ...(allocation.chickpeaReviews.length ? { chickpeaReviews: allocation.chickpeaReviews } : {}),
    ...(meal.personalAmountIndices?.some(index => mealAmountBasis(meal, index) === "personal_scaled") ? { personalAmountsApplied: true } : {}),
    shopping: buildShoppingList([meal], pantry, today).map(({ name, measure, needsReview, preparationNote, notes, sources }) => ({ name, measure, needsReview, notes,
      ...(preparationNote ? { preparationNote } : {}), ...(sources[0]?.citrusReview ? { citrusReview: sources[0].citrusReview } : {}),
      ...(sources[0]?.chickpeaReview ? { chickpeaReview: sources[0].chickpeaReview } : {}) })) };
}

function reviewForRequirement(allocation: MealStockAllocation | undefined, requirement: Requirement, meal: PlannedMeal) {
  const indexes = requirement.ingredientIndexes.get(meal);
  return allocation?.citrusReviews.find(review => review.lines.some(line =>
    line.ingredientIndexes.some(index => indexes?.has(index))));
}

function requirementKey(requirement: Pick<Requirement, "name" | "identity" | "raw" | "parsed" | "pastaMeasures">, forShopping = false): string {
  const fruitCount = requirement.parsed?.dimension === "count" && citrusPreparation(requirement.name)?.counted;
  const parts: (number | string)[] = [requirement.identity, fruitCount ? "fruit-count" : requirement.parsed?.dimension ?? "review", requirement.parsed ? "" : requirement.raw.toLowerCase()];
  // Allocate each recipe's stated equivalents separately. Once allocation is
  // complete, gram shortages for the same food can share a weekly Shopping row.
  const measures = requirement.pastaMeasures;
  if (!forShopping && measures) parts.push(measures.grams, measures.milliliters, measures.ounceGrams ?? "");
  return JSON.stringify(parts);
}

function dateAfter(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function currentLocalDate(value = new Date()): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

function setZested(stock: PantryStock, value: number) {
  if (value > 0) stock.zestedCount = cleanNumber(value);
  else delete stock.zestedCount;
}

function stockOrder(a: PantryStock, b: PantryStock) {
  return (a.useBy ?? "9999-12-31").localeCompare(b.useBy ?? "9999-12-31") || a.id.localeCompare(b.id);
}

type CitrusNeed = { requirement: Requirement; part: "juice" | "zest"; remaining: number; counted: boolean };

function fruitReviewLine(meal: PlannedMeal, need: CitrusNeed): CitrusReview["lines"][number] {
  const { requirement, remaining, counted } = need;
  const ingredientIndexes = [...(requirement.ingredientIndexes.get(meal) ?? [])];
  const single = ingredientIndexes.length === 1 ? ingredientIndexes[0] : undefined;
  const source = single !== undefined ? meal.recipe?.ingredients[single] : undefined;
  const sourceUnit = source?.measure.trim();
  const sourceAmount = sourceUnit && parseMeasure(sourceUnit);
  const unit = requirement.parsed?.unit;
  const display = (quantity: number) => counted ? `${displayQuantity(quantity)} ${citrusPreparation(requirement.name)!.fruit}${quantity === 1 ? "" : "s"}`
    : unit ? formatMeasure(quantity, unit) : requirement.raw || "Amount unspecified";
  const required = sourceUnit && sourceAmount && sourceAmount.unit === unit && sourceAmount.quantity === requirement.quantity
    ? sourceUnit : display(requirement.quantity);
  return { name: source?.name ?? requirement.name, required,
    remaining: remaining === requirement.quantity ? required : display(remaining), ingredientIndexes };
}

/** Apply one dinner's juice/zest to physical fruit. Zesting changes the usable peel;
 * juicing uses the fruit, taking already-zested fruit first for juice alone. */
function prepareCitrus(stock: PantryStock[], juice: number, zest: number, shared: number, allowLoose: boolean, soon: string) {
  let usedJuice = 0, usedZest = 0, measuredJuice = 0, measuredZest = 0, soonJuice = 0, soonZest = 0;
  const touched = new Set<string>();
  const looseUsed = new Map<string, number>();
  function take(part: "both" | "juice" | "zest", requested: number, zestedOnly: boolean) {
    let remaining = requested;
    for (const batch of stock) {
      if (remaining <= 0) break;
      const parsed = parseMeasure(batch.measure);
      const zested = batch.zestedCount ?? 0;
      const total = parsed?.quantity ?? (allowLoose ? Infinity : 0);
      const capacity = zestedOnly ? Math.min(total, zested) : Math.max(0, total - zested);
      const use = cleanNumber(Math.min(remaining, capacity));
      if (use <= 0) continue;
      remaining = cleanNumber(remaining - use);
      const dated = parsed && batch.useBy && batch.useBy <= soon;
      if (part !== "zest") {
        usedJuice += use;
        if (parsed) measuredJuice += use;
        if (dated) soonJuice += use;
        if (parsed) batch.measure = storedQuantity(total - use);
        if (zestedOnly) setZested(batch, zested - use);
      }
      if (part !== "juice") {
        usedZest += use;
        if (parsed) measuredZest += use;
        if (dated) soonZest += use;
        if (part === "zest") setZested(batch, zested + use);
      }
      touched.add(batch.id);
      if (!parsed) looseUsed.set(batch.id, cleanNumber((looseUsed.get(batch.id) ?? 0) + use));
    }
    return remaining;
  }
  take("both", shared, false);
  const extraJuice = take("juice", cleanNumber(juice - usedJuice), true);
  take("juice", extraJuice, false);
  take("zest", cleanNumber(zest - usedZest), false);
  return { usedJuice, usedZest, measuredJuice, measuredZest, soonJuice, soonZest, touched, looseUsed };
}

function allocateCitrus(meal: PlannedMeal, requirements: Requirement[], stock: PantryStock[],
  stockDate: string, soon: string, covered: Map<string, number>, measured: Map<string, number>,
  usedSoon: Map<string, number>, touched: Set<string>, looseUsed: Map<string, number>): CitrusReview[] {
  const byFruit = new Map<CitrusFruit, CitrusNeed[]>();
  for (const requirement of requirements) {
    const prep = citrusPreparation(requirement.name);
    if (!prep) continue;
    const remaining = cleanNumber(requirement.quantity - (covered.get(requirementKey(requirement)) ?? 0));
    if (requirement.parsed && remaining <= 0) continue;
    const items = byFruit.get(prep.fruit) ?? [];
    items.push({ requirement, part: prep.part, remaining, counted: prep.counted && requirement.parsed?.dimension === "count" });
    byFruit.set(prep.fruit, items);
  }
  const reviews: CitrusReview[] = [];
  for (const [fruit, allNeeds] of byFruit) {
    const eligible = stock.filter(batch => canonicalIngredient(batch.name) === fruit && pantryStockEligibility(batch, stockDate).eligible);
    const hasCountUnit = (batch: PantryStock) => (parseMeasure(batch.measure)?.dimension ?? "count") === "count";
    const batches = eligible.filter(hasCountUnit)
      .sort((a, b) => Number(!parseMeasure(a.measure)) - Number(!parseMeasure(b.measure)) || stockOrder(a, b));
    const onlyZested = batches.length > 0 && batches.length === eligible.length && batches.every(batch => {
      const parsed = parseMeasure(batch.measure);
      return parsed && (batch.zestedCount ?? 0) >= parsed.quantity;
    });
    // A fully zested batch can still supply a measured juice line. Its missing
    // zest remains a separate purchase even after the juice is confirmed.
    const needs = onlyZested ? allNeeds.filter(need => need.part === "juice") : allNeeds;
    if (!needs.length) continue;
    const needsZest = needs.some(need => need.part === "zest");
    const needsJuice = needs.some(need => need.part === "juice");
    const totalCount = cleanNumber(batches.reduce((n, batch) => n + (parseMeasure(batch.measure)?.quantity ?? 0), 0));
    const intactCount = cleanNumber(batches.reduce((n, batch) => n + Math.max(0,
      (parseMeasure(batch.measure)?.quantity ?? 0) - (batch.zestedCount ?? 0)), 0));
    const stated = (part: "juice" | "zest") => needs.reduce((n, need) => n + (need.counted && need.part === part ? need.remaining : 0), 0);
    const statedJuice = stated("juice"), statedZest = stated("zest");
    const exactJuice = needsJuice && needs.every(need => need.part !== "juice" || need.counted);
    // If only zest is unmeasured, extra already-zested fruit can help solely
    // up to the recipe's explicitly stated juice requirement.
    const availableCount = !needsJuice ? intactCount : needsZest && exactJuice
      ? Math.min(totalCount, cleanNumber(intactCount + statedJuice)) : totalCount;
    const hasUncounted = batches.some(batch => !parseMeasure(batch.measure));
    const stockMeasureToReview = !availableCount && !hasUncounted ? eligible.find(batch => !hasCountUnit(batch))?.measure : undefined;
    const lines = needs.map(need => fruitReviewLine(meal, need));
    const basis = JSON.stringify(needs.map(({ requirement, remaining, counted, part }, index) =>
      [lines[index].ingredientIndexes, part, counted, requirement.parsed?.dimension ?? requirement.raw, requirement.quantity, remaining]));
    const stored = meal.citrusChoices?.find(choice => choice.fruit === fruit);
    const choice = stored?.basis === basis ? stored : undefined;
    const exact = needs.every(need => need.counted);
    if (!availableCount && !hasUncounted && !stockMeasureToReview && !stored && (!exact || !batches.length)) continue;
    const manual = choice?.count;
    const enough = typeof manual === "number" && Number.isFinite(manual) && manual > 0
      && manual >= Math.max(statedJuice, statedZest) && ((manual <= availableCount && statedZest <= intactCount) || hasUncounted)
      && !(exact && needsJuice && needsZest && manual > cleanNumber(statedJuice + statedZest));
    const status: CitrusReview["status"] = choice?.count === null ? "buy" : enough ? "confirmed"
      : exact && !stockMeasureToReview && !stored && (!hasUncounted || availableCount >= Math.max(statedJuice, statedZest)) ? "automatic" : "check";
    const minimumCount = Math.max(statedJuice, statedZest);
    const review = { fruit, basis, lines, status, count: enough ? manual : null, availableCount, hasUncounted,
      ...(stockMeasureToReview ? { stockMeasureToReview } : {}), ...(minimumCount ? { minimumCount } : {}) };
    reviews.push(review);
    if (status === "buy" || (status === "check" && stored)) continue;
    // A user can explicitly cover an uncounted batch for this dinner only.
    const exactZest = needsZest && needs.every(need => need.part !== "zest" || need.counted);
    const juice = enough && needsJuice && !(needsZest && exactJuice) ? manual : statedJuice;
    const zest = enough && needsZest && !(needsJuice && exactZest)
      ? Math.min(manual, hasUncounted ? manual : intactCount) : statedZest;
    const shared = enough ? Math.max(0, cleanNumber(juice + zest - manual)) : Math.min(juice, zest);
    const result = prepareCitrus(batches, juice, zest, shared, enough, soon);
    result.touched.forEach(id => touched.add(id));
    result.looseUsed.forEach((used, id) => looseUsed.set(id, used));
    for (const part of ["juice", "zest"] as const) {
      const target = part === "juice" ? juice : zest;
      if (!target) continue;
      const used = part === "juice" ? result.usedJuice : result.usedZest;
      const known = part === "juice" ? result.measuredJuice : result.measuredZest;
      const dated = part === "juice" ? result.soonJuice : result.soonZest;
      for (const need of needs.filter(n => n.part === part && (enough || n.counted))) {
        const key = requirementKey(need.requirement);
        // An unmeasured source is cleared only by an explicit cook's confirmation.
        const quantity = need.requirement.parsed ? need.remaining : 1;
        covered.set(key, cleanNumber((covered.get(key) ?? 0) + quantity * used / target));
        measured.set(key, cleanNumber((measured.get(key) ?? 0) + quantity * known / target));
        usedSoon.set(key, cleanNumber((usedSoon.get(key) ?? 0) + quantity * dated / target));
      }
    }
    if (status === "automatic") {
      review.count = Math.max(result.usedJuice, result.usedZest);
      if (result.usedJuice < juice || result.usedZest < zest) {
        const saved = reviews[reviews.length - 1];
        saved.partiallyCovered = true;
        for (const [index, need] of needs.entries()) {
          const remaining = cleanNumber(need.requirement.quantity - (covered.get(requirementKey(need.requirement)) ?? 0));
          saved.lines[index].remaining = fruitReviewLine(meal, { ...need, remaining }).remaining;
        }
      }
    }
  }
  return reviews;
}

/** Allocate compatible known amounts only. This never changes real pantry stock. */
export function allocateMealStock(meal: PlannedMeal, pantry: PantryStock[], today = currentLocalDate()): MealStockAllocation {
  const stock = uniquePantry(pantry).map((item) => ({ ...item }));
  const touched = new Set<string>();
  const originals = new Map(pantry.map(batch => [batch.id, batch]));
  const looseUsed = new Map<string, number>();
  const notes: string[] = [];
  const coveredByGroup = new Map<string, number>();
  const requirements = requirementsFor([meal]).sort((a, b) => pastaAllocationOrder(a.identity) - pastaAllocationOrder(b.identity)
    || Number(b.chickpeaReview?.form === "canned") - Number(a.chickpeaReview?.form === "canned")
    || Number(Boolean(a.pastaMeasures)) - Number(Boolean(b.pastaMeasures)));
  const measuredByGroup = new Map<string, number>();
  const soonByGroup = new Map<string, number>();
  const stockDate = meal.date > today ? meal.date : today;
  const soon = dateAfter(stockDate, 3);
  for (const [index, requirement] of requirements.entries()) {
    if (!requirement.parsed) continue;
    let remaining = requirement.quantity;
    let usedSoon = 0;
    const drainCan = requirement.parsed.dimension === "count:can" && beanCanLabel(requirement.name)?.drained;
    const matches = matchingStock(requirement, stock);
    // A shape-specific line can use cups or grams, while another line in the
    // same dinner may need the gram batch specifically. Use unshared stock first.
    const neededElsewhere = new Set<string>();
    if (requirement.pastaMeasures && index + 1 < requirements.length) {
      const singleUnitNeeds = requirements.slice(index + 1).filter(other => other.parsed && !other.pastaMeasures);
      for (const match of matches) {
        const dimension = match.parsed?.dimension;
        if (dimension && singleUnitNeeds.some(other => other.parsed?.dimension === dimension
          && pantryStockMatches(other.name, dimension, match.stock, other.identity))) neededElsewhere.add(match.stock.id);
      }
    }
    matches.sort((a, b) => {
      // An already drained batch cannot serve a later dinner that needs the liquid.
      if (drainCan) {
        const preparationOrder = Number(Boolean(beanCanLabel(b.stock.name)?.drained)) - Number(Boolean(beanCanLabel(a.stock.name)?.drained));
        if (preparationOrder) return preparationOrder;
      }
      return Number(neededElsewhere.has(a.stock.id)) - Number(neededElsewhere.has(b.stock.id)) || stockOrder(a.stock, b.stock);
    });
    for (const match of matches) {
      const eligibility = pantryStockEligibility(match.stock, stockDate);
      if (!eligibility.eligible) {
        notes.push(`${requirement.name}: ${eligibility.reason} Not deducted.`);
        continue;
      }
      if (!match.parsed || remaining <= 0) continue;
      const factor = stockCreditFactor(requirement, match.parsed, match.stock.measure);
      if (factor === null) continue;
      const intact = match.parsed.dimension === "count" ? Math.max(0, match.parsed.quantity - (match.stock.zestedCount ?? 0)) : match.parsed.quantity;
      const consumed = Math.min(remaining / factor, intact);
      if (consumed <= 0) continue;
      const credited = Math.min(remaining, cleanNumber(consumed * factor));
      remaining = cleanNumber(remaining - credited);
      if (match.stock.useBy && match.stock.useBy <= soon) usedSoon = cleanNumber(usedSoon + credited);
      touched.add(match.stock.id);
      const balance = cleanNumber(match.parsed.quantity - consumed);
      match.stock.measure = formatPantryBalance(balance, match.parsed, match.stock.measure, canonicalIngredient(match.stock.name));
    }
    const covered = cleanNumber(requirement.quantity - remaining);
    coveredByGroup.set(requirementKey(requirement), covered);
    measuredByGroup.set(requirementKey(requirement), covered);
    soonByGroup.set(requirementKey(requirement), usedSoon);
  }
  const citrusReviews = allocateCitrus(meal, requirements, stock, stockDate, soon, coveredByGroup, measuredByGroup, soonByGroup, touched, looseUsed);
  for (const review of citrusReviews) {
    if (review.status !== "confirmed" || review.count === null) continue;
    const parts = [...new Set(review.lines.map(line => citrusPreparation(line.name)?.part).filter(Boolean))];
    notes.push(`For the ${review.fruit} ${parts.join(" and ")}: ${displayQuantity(review.count)} ${review.fruit}${review.count === 1 ? "" : "s"} confirmed for this dinner.`);
  }
  let coverage = 0, useSoonCoverage = 0;
  const coveredForShopping = requirements.some(item => item.pastaMeasures) ? new Map<string, number>() : coveredByGroup;
  for (const requirement of requirements) {
    const key = requirementKey(requirement);
    const covered = coveredByGroup.get(key) ?? 0;
    if (coveredForShopping !== coveredByGroup) {
      const shoppingKey = requirementKey(requirement, true);
      coveredForShopping.set(shoppingKey, cleanNumber((coveredForShopping.get(shoppingKey) ?? 0) + covered));
    }
    if (!requirement.parsed) {
      if (requirement.chickpeaReview?.form === null) notes.push(`${chickpeaChoiceNote(requirement.chickpeaReview)} No chickpeas deducted.`);
      else if (!covered) notes.push(...preparationNotes(requirement.name, stock, stockDate),
        `${requirement.name}: required amount needs review; enter a measured dinner amount before subtracting pantry stock. No stock deducted.`, ...requirement.descriptions);
      continue;
    }
    const remaining = cleanNumber(requirement.quantity - covered);
    coverage += (measuredByGroup.get(key) ?? 0) / requirement.quantity;
    useSoonCoverage += (soonByGroup.get(key) ?? 0) / requirement.quantity;
    if (remaining > 0) notes.push(...(requirement.chickpeaReview ? [] : preparationNotes(requirement.name, stock, stockDate)), ...pantryComparisonNotes(requirement, stock, stockDate), `${requirement.name}: ${formatMeasure(remaining, requirement.parsed.unit)} not covered by quantified, compatible pantry stock; not deducted.`);
    if (requirement.needsReview) notes.push(...requirement.descriptions);
  }
  const updated = new Map(stock.map(batch => [batch.id, batch]));
  const deductions: PantryDeduction[] = [];
  for (const id of touched) {
    const original = originals.get(id)!, batch = updated.get(id)!;
    if (original.measure === batch.measure && original.zestedCount === batch.zestedCount && !looseUsed.has(id)) continue;
    deductions.push({ pantryId: id, name: original.name, before: original.measure, after: batch.measure,
      ...(original.useBy ? { useBy: original.useBy } : {}), ...(original.location ? { location: original.location } : {}),
      ...(looseUsed.has(id) ? { fruitUsed: looseUsed.get(id) } : {}),
      ...(original.zestedCount !== batch.zestedCount ? { zestedBefore: original.zestedCount ?? 0, zestedAfter: batch.zestedCount ?? 0 } : {}) });
  }
  const chickpeaReviews = dinnerChickpeaReviews(meal);
  for (const review of chickpeaReviews) {
    const requirement = requirements.find(line => line.ingredientIndexes.get(meal)?.has(review.ingredientIndex));
    if (!requirement || requirement.parsed && (coveredByGroup.get(requirementKey(requirement)) ?? 0) >= requirement.quantity) continue;
    review.bareBatches = unidentifiedChickpeaBatches(stock, stockDate, review, requirement.parsed?.dimension);
  }
  const denominator = requirements.length;
  return { mealId: meal.id, date: meal.date, pantry: stock, deductions, notes, citrusReviews, chickpeaReviews,
    coverage: denominator ? coverage / denominator : 0, useSoonCoverage: denominator ? useSoonCoverage / denominator : 0,
    ingredientIdentities: [...new Set(requirements.filter(item => item.chickpeaReview?.form !== null).map(item => item.parsed?.dimension === "count:can"
      ? pantryIdentityForMeasure(item.name, item.parsed.dimension) : item.identity))], coveredByGroup, coveredForShopping };
}

/** A single virtual inventory prevents later dinners from spending the same stock. */
export function* mealAllocationsInOrder(meals: PlannedMeal[], pantry: PantryStock[], today: string) {
  let remaining = pantry;
  for (const meal of meals.filter(item => item.status !== "cooked").sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const allocation = allocateMealStock(meal, remaining, today);
    yield allocation;
    remaining = allocation.pantry;
  }
}

export function allocateStockForMeals(meals: PlannedMeal[], pantry: PantryStock[], today = currentLocalDate()): { pantry: PantryStock[]; allocations: MealStockAllocation[] } {
  const allocations = [...mealAllocationsInOrder(meals, pantry, today)];
  return { pantry: allocations.at(-1)?.pantry ?? uniquePantry(pantry).map(stock => ({ ...stock })), allocations };
}

export interface PantryUnitMismatch {
  pantryId: string;
  mealId: string;
  date: string;
  title: string;
  ingredient: string;
  requiredUnit: string;
}

/** Structured review evidence from the same grouped requirements and sequential allocation. */
export function pantryUnitMismatches(meals: PlannedMeal[], pantry: PantryStock[], today: string): PantryUnitMismatch[] {
  const mealsById = new Map(meals.map(meal => [meal.id, meal]));
  const { allocations } = allocateStockForMeals(meals, pantry, today);
  const mismatches: PantryUnitMismatch[] = [];
  for (const allocation of allocations) {
    const meal = mealsById.get(allocation.mealId)!;
    const stockDate = meal.date > today ? meal.date : today;
    for (const requirement of requirementsFor([meal])) {
      const required = requirement.parsed;
      if (!required || requirement.needsReview
        || (allocation.coveredByGroup.get(requirementKey(requirement)) ?? 0) >= requirement.quantity) continue;
      // Use this dinner's remaining stock, not batches already spent by it or earlier dinners.
      for (const match of matchingStock(requirement, allocation.pantry)) {
        if (match.kind !== "known" || !match.parsed || stockCreditFactor(requirement, match.parsed, match.stock.measure) !== null
          || !pantryStockEligibility(match.stock, stockDate).eligible) continue;
        mismatches.push({ pantryId: match.stock.id, mealId: meal.id, date: meal.date,
          title: meal.title || meal.recipe?.title || "Untitled meal", ingredient: requirement.name, requiredUnit: required.unit });
      }
    }
  }
  return mismatches;
}

interface ShoppingGroup {
  key: string;
  item: ShoppingItem;
  missing: number | null;
  unit: string | null;
}

interface FruitPurchase {
  group: ShoppingGroup;
  portions: Array<{ date: string; part: "whole" | "juice" | "zest"; required: number; missing: number }>;
}

// Bought fruit can provide zest today and juice later. Counted whole fruit
// served separately needs its own intact peel.
function fruitTotal(entries: FruitPurchase[], amount: "required" | "missing", checkOnly: boolean) {
  const byDate = new Map<string, { whole: number; juice: number; zest: number }>();
  for (const { portions } of entries) for (const portion of portions) {
    const totals = byDate.get(portion.date) ?? { whole: 0, juice: 0, zest: 0 };
    totals[portion.part] += portion[amount];
    byDate.set(portion.date, totals);
  }
  let purchased = 0, zested = 0;
  for (const date of [...byDate.keys()].sort()) {
    const parts = byDate.get(date)!;
    purchased += parts.whole + parts.zest + Math.max(0, parts.juice - parts.zest - zested);
    zested = checkOnly ? 0 : Math.max(0, zested + parts.zest - parts.juice);
  }
  return cleanNumber(purchased);
}

function combineFruitPurchases(groups: ShoppingGroup[], fruitPurchases: Map<string, FruitPurchase[]>) {
  const combined = new Set<ShoppingGroup>();
  for (const entries of fruitPurchases.values()) {
    if (entries.length < 2) continue;
    const checkOnly = entries.some(({ group }) => group.item.sources.some(source => source.citrusReview?.status === "check"));
    const required = fruitTotal(entries, "required", checkOnly);
    const missing = fruitTotal(entries, "missing", checkOnly);
    const rows = entries.map(entry => entry.group.item), first = rows[0];
    entries[0].group.missing = missing;
    const sources = new Map<string, ShoppingIngredientSource>();
    for (const row of rows) for (const source of row.sources) {
      const previous = sources.get(source.mealId);
      sources.set(source.mealId, { ...previous, ...source,
        ingredientIndexes: [...new Set([...(previous?.ingredientIndexes ?? []), ...source.ingredientIndexes])].sort((a, b) => a - b),
        reviewWarnings: [...new Set([...(previous?.reviewWarnings ?? []), ...source.reviewWarnings])] });
    }
    first.sources = [...sources.values()].sort((a, b) => a.date.localeCompare(b.date));
    first.mealDates = first.sources.map(source => source.date);
    first.recipeTitles = [...new Set(rows.flatMap(row => row.recipeTitles))].sort();
    first.notes = [...new Set(rows.flatMap(row => row.notes))];
    first.needsReview = rows.some(row => row.needsReview);
    first.preparationNote = rows.find(row => row.preparationNote)?.preparationNote;
    first.key = JSON.stringify([canonicalIngredient(first.name), "count", required, missing,
      ...(first.sources.some(source => source.citrusReview?.status === "check") ? ["check-citrus"] : [])]);
    first.measure = formatMeasure(missing, "count");
    first.requiredMeasure = formatMeasure(required, "count");
    first.pantryMeasure = formatMeasure(required - missing, "count");
    for (const { group } of entries.slice(1)) combined.add(group);
  }
  return groups.filter(group => !combined.has(group));
}

function shoppingGroups(meals: PlannedMeal[], pantry: PantryStock[], today: string): ShoppingGroup[] {
  const stock = uniquePantry(pantry);
  const allocation = allocateStockForMeals(meals, stock, today);
  const byMealId = new Map(allocation.allocations.map(result => [result.mealId, result]));
  const mealRequirements = new Map<PlannedMeal, Map<string, Requirement>>();
  function portionFor(meal: PlannedMeal, key: string) {
    if (!mealRequirements.has(meal)) mealRequirements.set(meal, new Map(requirementsFor([meal], true).map(line => [requirementKey(line, true), line])));
    return mealRequirements.get(meal)!.get(key)!;
  }
  const weekly = requirementsFor(meals, true).flatMap(requirement => {
    const prep = citrusPreparation(requirement.name);
    const mealsWithShapeCheck = new Set<PlannedMeal>();
    if (!prep && pastaRequirementKeys(requirement.identity).length) {
      for (const meal of requirement.ingredientIndexes.keys()) {
        const shape = pastaShapeNote(requirement, allocation.pantry, meal.date > today ? meal.date : today);
        if (shape) mealsWithShapeCheck.add(meal);
      }
    }
    if (!prep && !mealsWithShapeCheck.size && !requirement.chickpeaReview?.form) return [requirement];
    const key = requirementKey(requirement, true);
    const groups = new Map<string, PlannedMeal[]>();
    for (const meal of requirement.ingredientIndexes.keys()) {
      const portion = portionFor(meal, key);
      const result = byMealId.get(meal.id);
      if ((result?.coveredForShopping.get(key) ?? 0) >= (portion.parsed ? portion.quantity : 1)) continue;
      const review = reviewForRequirement(result, requirement, meal);
      // Only the definite quantity is purchasable. Pending decisions can clear
      // independently even when another dinner uses the same ingredient this week.
      const group = review?.status === "check" || mealsWithShapeCheck.has(meal) ? "check" :
        prep?.counted && portion.parsed?.dimension === "count" && review?.status === "buy" ? "prepared" : "buy";
      const dinners = groups.get(group) ?? [];
      dinners.push(meal);
      groups.set(group, dinners);
    }
    return [...groups.values()].map(dinners => dinners.length === requirement.ingredientIndexes.size ? requirement
      : requirementsFor(dinners, true).find(line => requirementKey(line, true) === key)!);
  });
  const groups: ShoppingGroup[] = [];
  const fruitPurchases = new Map<string, FruitPurchase[]>();
  for (const requirement of weekly) {
    const key = requirementKey(requirement, true);
    const matches = matchingStock(requirement, stock);
    const prep = citrusPreparation(requirement.name);
    const recipeTitles = [...requirement.recipeTitles].sort();
    const contributingMeals = [...requirement.ingredientIndexes.keys()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const mealDates = [...new Set(contributingMeals.map(meal => meal.date))];
    const stockDates = [...new Set(mealDates.map((date) => date > today ? date : today))];
    const warningsByDate = new Map(stockDates.map(date => [date, {
      preparation: requirement.chickpeaReview ? [] : preparationNotes(requirement.name, stock, date),
      comparison: requirement.pastaMeasures ? [] : pantryComparisonNotes(requirement, stock, date, allocation.pantry),
    }]));
    const shapeNotes = new Set<string>();
    const comparisonNotes = new Set<string>();
    const sources = contributingMeals.map(meal => {
      const date = meal.date > today ? meal.date : today;
      const warnings = warningsByDate.get(date)!;
      const result = byMealId.get(meal.id);
      const comparison = requirement.pastaMeasures && result ? requirementsFor([meal])
        .filter(line => requirementKey(line, true) === key && (result.coveredByGroup.get(requirementKey(line)) ?? 0) < line.quantity)
        .flatMap(line => pantryComparisonNotes(line, result.pantry, date)) : warnings.comparison.filter(note =>
          note !== garlicBulbNote || (result?.coveredForShopping.get(key) ?? 0) < portionFor(meal, key).quantity);
      for (const note of comparison) comparisonNotes.add(note);
      const shape = pastaShapeNote(requirement, allocation.pantry, date);
      if (shape) shapeNotes.add(shape);
      const citrusReview = prep && reviewForRequirement(result, requirement, meal);
      const chickpeaReview = requirement.chickpeaReview && result?.chickpeaReviews.find(review =>
        requirement.ingredientIndexes.get(meal)?.has(review.ingredientIndex));
      return { mealId: meal.id, date: meal.date, ingredientIndexes: [...requirement.ingredientIndexes.get(meal)!],
        ...(citrusReview ? { citrusReview } : {}),
        ...(chickpeaReview ? { chickpeaReview: { ...chickpeaReview,
          bareBatches: unidentifiedChickpeaBatches(allocation.pantry, date, chickpeaReview, requirement.parsed?.dimension) } } : {}),
        reviewWarnings: [...(shape ? [shape] : []), ...warnings.preparation, ...comparison] };
    });
    const warnings = [...warningsByDate.values()];
    const check = sources.find(source => source.citrusReview?.status === "check")?.citrusReview;
    const preparation = [...new Set([...shapeNotes, ...warnings.flatMap(value => value.preparation)])];
    if (comparisonNotes.delete(garlicBulbNote)) preparation.unshift(garlicBulbNote);
    if (check) preparation.unshift(`Check your ${check.fruit}s before buying ${requirement.name}.`);
    const comparison = [...comparisonNotes];
    const exclusions = [...new Set(matches.flatMap(({ stock: entry }) => stockDates.flatMap((date) => {
      const eligibility = pantryStockEligibility(entry, date);
      return eligibility.eligible ? [] : [`${requirement.name}: ${eligibility.reason}`];
    })))];
    const notes = [...requirement.descriptions].sort().concat(preparation, comparison, exclusions);
    const decision = check ? ["check-citrus"] : shapeNotes.size ? ["check-shape"] : [];
    if (requirement.chickpeaReview?.form === null) {
      const measure = chickpeaOptionText(requirement.chickpeaReview);
      const item = { key: requirement.identity, name: requirement.name, measure, requiredMeasure: measure, pantryMeasure: "0",
        needsReview: true, preparationNote: chickpeaChoiceNote(requirement.chickpeaReview), notes, recipeTitles, mealDates, sources };
      groups.push({ key: requirement.identity, item, missing: null, unit: null });
      continue;
    }
    if (!requirement.parsed) {
      notes.push(`${requirement.name}: required amount is not quantified; enter a measured dinner amount before subtracting pantry stock.`);
      const label = requirement.raw || (startsWithAmount.test(requirement.name) ? "Check source amount" : "Amount missing");
      const measure = `${label}${requirement.occurrences > 1 ? ` · ${requirement.occurrences} occurrences` : ""}`;
      const item = {
        key: JSON.stringify([requirement.identity, "review", requirement.raw.toLowerCase(), requirement.scales.slice().sort((a, b) => a - b), ...decision]),
        name: requirement.name,
        measure,
        requiredMeasure: measure,
        pantryMeasure: matches.filter(({ stock: entry }) => stockDates.some((date) => pantryStockEligibility(entry, date).eligible)).map(({ stock: entry }) => entry.measure || "Unknown amount").join(" + ") || "0",
        needsReview: true,
        ...(shapeNotes.size ? { checkPastaShape: true } : {}),
        ...(preparation.length ? { preparationNote: preparation[0] } : {}),
        notes,
        recipeTitles,
        mealDates,
        sources,
      };
      groups.push({ key: JSON.stringify([requirement.identity, "review", requirement.raw.toLowerCase(), ...decision]), item, missing: null, unit: null });
      continue;
    }
    const { unit, dimension } = requirement.parsed;
    const fruitCount = prep?.counted && dimension === "count";
    const buyPrepared = fruitCount && sources.every(source => source.citrusReview?.status === "buy");
    const purchaseName = fruitCount ? (buyPrepared ? requirement.identity : prep.fruit) : requirement.name;
    const available = cleanNumber(contributingMeals.reduce((sum, meal) => sum + (byMealId.get(meal.id)?.coveredForShopping.get(key) ?? 0), 0));
    const needsReview = requirement.needsReview || preparation.length > 0 || comparison.length > 0 || Boolean(buyPrepared);
    if (buyPrepared) notes.push(`The recipe gives a fruit count. Enter the amount of ${requirement.identity} for this dinner to compare it with purchased stock.`);
    const missing = cleanNumber(Math.max(0, requirement.quantity - available));
    if (missing === 0) continue;
    const item: ShoppingItem = {
      key: JSON.stringify([requirement.identity, fruitCount ? (buyPrepared ? "prepared-from-fruit" : "fruit-count") : dimension, requirement.quantity, missing, ...decision]),
      name: purchaseName,
      measure: buyPrepared ? `${prep.part} of ${formatMeasure(missing, unit)} ${prep.fruit}${missing === 1 ? "" : "s"}` : formatMeasure(missing, unit),
      requiredMeasure: formatMeasure(requirement.quantity, unit),
      pantryMeasure: formatMeasure(available, unit),
      needsReview,
      ...(shapeNotes.size ? { checkPastaShape: true } : {}),
      ...(preparation.length ? { preparationNote: preparation[0] } : {}),
      notes,
      recipeTitles,
      mealDates,
      sources,
    };
    const whole = canonicalIngredient(purchaseName);
    const wholeFruit = dimension === "count" && (whole === "lemon" || whole === "lime" || whole === "orange");
    // Whole fruit may combine several preparations. Its comparison identity also
    // applies when just one of those preparations appears in the current week.
    const group: ShoppingGroup = { key: JSON.stringify([wholeFruit ? whole : requirement.identity,
      buyPrepared ? "prepared-from-fruit" : dimension, "", ...decision]), item, missing, unit };
    groups.push(group);
    if (wholeFruit) {
      const fruitKey = whole + (check ? "-check" : "-buy");
      const entries = fruitPurchases.get(fruitKey) ?? [];
      const portions = contributingMeals.map(meal => {
        const required = portionFor(meal, key).quantity;
        const used = byMealId.get(meal.id)?.coveredForShopping.get(key) ?? 0;
        return { date: meal.date, part: prep?.part ?? "whole" as const, required, missing: cleanNumber(Math.max(0, required - used)) };
      });
      entries.push({ group, portions });
      fruitPurchases.set(fruitKey, entries);
    }
  }
  return combineFruitPurchases(groups, fruitPurchases);
}

export function buildShoppingList(meals: PlannedMeal[], pantry: PantryStock[], today = currentLocalDate()): ShoppingItem[] {
  return shoppingGroups(meals, pantry, today).map(group => group.item);
}

export interface ShoppingDelta {
  key: string;
  name: string;
  before: string | null;
  after: string | null;
  added: string | null;
  needsReview: boolean;
}

/** Compare compatible shortages, including repeated unquantified requirements.
 * Purchase keys intentionally change with total required amounts and are unsuitable for matching rows. */
export function shoppingListDelta(before: PlannedMeal[], after: PlannedMeal[], pantry: PantryStock[], today: string, nextPantry = pantry): ShoppingDelta[] {
  const previous = new Map(shoppingGroups(before, pantry, today).map(group => [group.key, group]));
  const next = new Map(shoppingGroups(after, nextPantry, today).map(group => [group.key, group]));
  const changes: ShoppingDelta[] = [];
  for (const key of new Set([...next.keys(), ...previous.keys()])) {
    const oldRow = previous.get(key), newRow = next.get(key);
    if (oldRow && newRow && oldRow.item.needsReview === newRow.item.needsReview &&
      (newRow.missing === null ? oldRow.item.key === newRow.item.key && oldRow.item.measure === newRow.item.measure : oldRow.missing === newRow.missing)) continue;
    const needsReview = Boolean(oldRow?.item.needsReview || newRow?.item.needsReview);
    const extra = cleanNumber((newRow?.missing ?? 0) - (oldRow?.missing ?? 0));
    changes.push({ key, name: (newRow ?? oldRow)!.item.name, before: oldRow?.item.measure ?? null,
      after: newRow?.item.measure ?? null, added: !needsReview && newRow?.unit && extra > 0 ? formatMeasure(extra, newRow.unit) : null, needsReview });
  }
  return changes;
}

export function consumptionPreview(meal: PlannedMeal, pantry: PantryStock[], today = currentLocalDate()): { deductions: PantryDeduction[]; notes: string[] } {
  // Cooking happens now even when a dinner was originally planned for another day.
  const { deductions, notes } = allocateMealStock({ ...meal, date: today }, pantry, today);
  return { deductions, notes };
}

export function completeMeal(state: KitchenState, date: string, deduct: boolean, now = new Date().toISOString(), today = currentLocalDate(new Date(now))): KitchenState {
  const meal = state.meals[date];
  if (!meal || meal.status === "cooked") return state;
  // A retained completion record is also an idempotency guard for imported data.
  if (meal.completion) return { ...state, meals: { ...state.meals, [date]: { ...meal, status: "cooked" } } };
  const deductions = deduct ? consumptionPreview(meal, state.pantry, today).deductions : [];
  const afterById = new Map(deductions.map(deduction => [deduction.pantryId, deduction]));
  return {
    ...state,
    pantry: state.pantry.map(stock => {
      const deduction = afterById.get(stock.id);
      if (!deduction) return stock;
      const next = { ...stock, measure: deduction.after };
      if (deduction.zestedAfter !== undefined) setZested(next, deduction.zestedAfter);
      return next;
    }),
    meals: {
      ...state.meals,
      [date]: { ...meal, status: "cooked", completion: { id: `${date}:${meal.id}`, at: now, deductions } },
    },
  };
}

function previewMealUndo(state: KitchenState, date: string): { state: KitchenState; problem: string } {
  const meal = state.meals[date];
  if (!meal || (meal.status === "planned" && !meal.completion)) return { state, problem: "" };
  const pantry = state.pantry.slice();
  const existingIds = new Set(pantry.map((stock) => stock.id));
  const legacyRequirements = requirementsFor([{ ...meal, status: "planned" }]);
  for (const deduction of meal.completion?.deductions ?? []) {
    let name = deduction.name?.trim();
    if (!name) {
      const dimension = parseMeasure(deduction.before)?.dimension;
      const matches = legacyRequirements.filter(row => row.parsed && row.parsed.dimension === dimension);
      const candidates = new Set(matches.map(row => row.identity));
      name = matches[0]?.name;
      // Old receipts could record "3" → "1" for a batch named "garlic cloves".
      // Include its original count alongside eggs or other counted ingredients.
      if (dimension === "count") {
        for (const [index, row] of (meal.planningIngredients ?? meal.recipe?.ingredients ?? []).entries()) {
          if (isGarlicCloveName(row.name) && parseMeasure(meal.ingredientOverrides[index] ?? row.measure)?.dimension === "count") {
            candidates.add("cloves of garlic");
            name ??= row.name;
          }
        }
      }
      if (candidates.size !== 1) continue;
    }
    if (!name) continue;
    const before = parseStockMeasure(name, deduction.before);
    const after = parseStockMeasure(name, deduction.after);
    const zestedDelta = cleanNumber((deduction.zestedBefore ?? 0) - (deduction.zestedAfter ?? 0));
    const quantified = before && after && before.dimension === after.dimension;
    const quantity = quantified ? cleanNumber(before.quantity - after.quantity) : 0;
    if (!zestedDelta && quantity <= 0) continue;
    const remainingBatch = zestedDelta < 0 ? pantry.find(stock => stock.id === deduction.pantryId) : undefined;
    if (zestedDelta < 0 && (remainingBatch?.zestedCount ?? 0) < -zestedDelta) {
      // Once another dinner has juiced these zested fruits, removing the old
      // preparation would invalidate that dinner's Undo receipt.
      const dependent = Object.values(state.meals).find(other => other.id !== meal.id && other.completion
        && other.completion.at >= meal.completion!.at && other.completion.deductions.some(change =>
          change.pantryId === deduction.pantryId && (change.zestedBefore ?? 0) > (change.zestedAfter ?? 0)));
      if (dependent) return { state, problem: `Undo ${dependent.title || "the later dinner"} first to restore the zested fruit it used.` };
    }
    const index = pantry.findIndex((stock) => stock.id === deduction.pantryId);
    const currentStock = index >= 0 ? pantry[index] : undefined;
    const current = currentStock ? parseStockMeasure(currentStock.name, currentStock.measure) : null;
    if (currentStock && canonicalIngredient(currentStock.name) === canonicalIngredient(name)
      && chickpeaBatchForm(currentStock.name) === chickpeaBatchForm(name)
      && (current && quantified && current.dimension === before.dimension || !current && !quantified)) {
      const next = { ...currentStock };
      if (current && before && quantity > 0) {
        const key = canonicalIngredient(name);
        const dryPasta = key === "pasta" || pastaFitsShape("pasta", key);
        // A pasta batch's entered unit can determine which source equivalent
        // it uses. Restore that reading exactly when the balance is untouched.
        const keepEnteredUnit = dryPasta || key === "garlic" || Boolean(chickpeaBatchForm(name) || chickpeaCanSize(currentStock));
        // Keep an untouched fraction verbatim. When another dinner or edit has
        // changed the balance, preserve the full delta for any later Undo.
        const losesPrecision = Number(displayQuantity(before.quantity)) !== before.quantity;
        next.measure = (keepEnteredUnit || losesPrecision) && currentStock.measure === deduction.after ? deduction.before
          : formatPantryBalance(cleanNumber(current.quantity + quantity), current, currentStock.measure, key, true);
      }
      if (zestedDelta) setZested(next, Math.max(0, Math.min(current?.dimension === "count" ? current.quantity + quantity : Infinity,
        (next.zestedCount ?? 0) + zestedDelta)));
      pantry[index] = next;
      continue;
    }
    // The cook removed or replaced a zested row. Restore only fruit actually consumed.
    if (quantity <= 0 && zestedDelta <= 0) continue;
    // A deleted row restores only the consumed delta, not the stock the user
    // subsequently deleted. Incompatible edits stay intact in their own row.
    let id = deduction.pantryId;
    if (existingIds.has(id)) {
      let hash = 2166136261;
      for (const character of `${meal.completion?.id}:${deduction.pantryId}:${name}:${before?.dimension ?? "loose"}`) {
        hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
      }
      const base = `undo:${(hash >>> 0).toString(36)}`;
      id = base;
      for (let suffix = 2; existingIds.has(id); suffix += 1) id = `${base}:${suffix}`;
    }
    existingIds.add(id);
    pantry.push({ id, name, measure: before ? formatPantryBalance(quantity, before, deduction.before, canonicalIngredient(name)) : deduction.before,
      ...(zestedDelta > 0 ? { zestedCount: zestedDelta } : {}), ...(deduction.useBy ? { useBy: deduction.useBy } : {}),
      ...(deduction.location ? { location: deduction.location } : {}) });
  }
  // Check the complete restoration before changing either stock or completion.
  // Restoring into existing rows is still allowed when the pantry is full.
  if (pantry.length > 500) {
    const excess = pantry.length - 500;
    return { state, problem: `Make room in your pantry before undoing this dinner. Remove ${excess} pantry ${excess === 1 ? "row" : "rows"} so the restored stock fits within the 500-row limit.` };
  }
  const plannedMeal = { ...meal };
  delete plannedMeal.completion;
  return {
    state: {
      ...state,
      pantry,
      meals: { ...state.meals, [date]: { ...plannedMeal, status: "planned" } },
    },
    problem: "",
  };
}

/** Explain a blocked undo without changing the dinner or its pantry deductions. */
export function undoMealProblem(state: KitchenState, date: string): string {
  return previewMealUndo(state, date).problem;
}

export function undoMeal(state: KitchenState, date: string): KitchenState {
  return previewMealUndo(state, date).state;
}
