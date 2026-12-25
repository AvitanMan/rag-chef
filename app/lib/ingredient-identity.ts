import type { ChickpeaForm, CitrusFruit, PantryStock } from "./kitchen-types";
import { parseMeasure } from "./measures";

export const CHICKPEA_CAN_NAME = "canned chickpeas (15 oz)";

// Deliberately exact: related ingredients (for example rice and rice vinegar)
// are not interchangeable, and plural stemming would create false matches.
const INGREDIENT_ALIASES: Record<string, string> = {
  tomatoes: "tomato",
  onions: "onion",
  "red onions": "red onion",
  "white onions": "white onion",
  "yellow onions": "yellow onion",
  "spring onions": "spring onion",
  scallion: "spring onion",
  scallions: "spring onion",
  "green onion": "spring onion",
  "green onions": "spring onion",
  potatoes: "potato",
  carrots: "carrot",
  eggs: "egg",
  lemons: "lemon",
  limes: "lime",
  oranges: "orange",
  cucumbers: "cucumber",
  mushrooms: "mushroom",
  "bell peppers": "bell pepper",
  "chicken breasts": "chicken breast",
  chickpeas: "chickpea",
  courgette: "zucchini",
  courgettes: "zucchini",
  zucchinis: "zucchini",
};

function ingredientAlias(value: string): string {
  return Object.hasOwn(INGREDIENT_ALIASES, value) ? INGREDIENT_ALIASES[value] : value;
}

// Only reviewed, non-transforming descriptions of these foods are equivalent.
// Keep heat treatment, preservation, alternatives and different products intact.
const PREPARABLE_FOODS = new Set(["onion", "red onion", "white onion", "yellow onion", "spring onion", "carrot", "potato", "zucchini", "tomato", "cucumber", "mushroom", "bell pepper", "garlic", "cheese"]);
const SIZED_PRODUCE = new Set(["onion", "red onion", "white onion", "yellow onion", "carrot", "potato", "zucchini", "tomato", "cucumber", "bell pepper", "lemon", "lime", "orange"]);

// These actions change how fresh garlic is cut. A choice between two cuts
// still describes the same garlic. Other preparations keep their own identity.
const garlicCut = "(?:(?:finely |roughly |thinly )?(?:minced|chopped|crushed|sliced|diced|peeled|pressed|smashed|pounded)(?: fine)?)";
const garlicCuts = new RegExp("^(?:" + garlicCut + ")(?: (?:and|or) " + garlicCut + ")?$");
const garlicCloveLabel = new RegExp("^(?:(big|large|medium|small|whole) )?(?:(?:(fresh|raw|" + garlicCut + ") )?garlic cloves?|cloves? (?:of )?(?:(fresh|raw|" + garlicCut + ") )?garlic)$");

export function garlicForm(name: string): { name: string; cloves: boolean } | null {
  if (!/garlic/i.test(name)) return null;
  const label = name.toLowerCase().trim().replace(/\s+/g, " ");
  const [food, preparation, extra] = label.split(/\s*,\s*/);
  if (extra !== undefined || (preparation !== undefined && !garlicCuts.test(preparation))) return null;
  const clove = food.match(garlicCloveLabel);
  if (clove) {
    // Keep explicit size adjectives visible on the cooking line.
    const displayName = clove[1] ? label : [clove[2] ?? clove[3], "garlic"].filter(Boolean).join(" ") + (preparation ? ", " + preparation : "");
    return { name: displayName, cloves: true };
  }
  const prefix = food.endsWith(" garlic") ? food.slice(0, -" garlic".length) : "";
  if (food === "garlic" || prefix === "fresh" || prefix === "raw" || garlicCuts.test(prefix)) {
    return { name: label, cloves: false };
  }
  return null;
}

export function isGarlicCloveName(name: string): boolean {
  return garlicForm(name)?.cloves === true;
}

/** Only direct, single-fruit preparations carry a whole-fruit relationship. */
export function citrusPreparation(name: string): {
  fruit: CitrusFruit; part: "juice" | "zest"; fruitCount: number | null; counted: boolean;
} | null {
  if (!/lemon|lime|orange/i.test(name)) return null;
  const label = name.trim().toLowerCase().replace(/\s+/g, " ");
  const measured = label.match(/^(?:(?:fresh(?:ly[- ]squeezed)?|squeezed) )?(lemon|lime|orange) juice$/)
    ?? label.match(/^(?:(?:(?:freshly|finely)[- ])?grated |fresh )?(lemon|lime|orange) zest$/);
  if (measured) return { fruit: measured[1] as CitrusFruit, part: label.endsWith("juice") ? "juice" : "zest", fruitCount: null, counted: false };
  const counted = label.match(/^(juice|zest) of (.+?) (?:small |medium |large )?(lemon|lime|orange)s?$/);
  if (counted) {
    const count = parseMeasure(counted[2]);
    if (count?.dimension === "count" && count.quantity > 0) {
      return { fruit: counted[3] as CitrusFruit, part: counted[1] as "juice" | "zest", fruitCount: count.quantity, counted: true };
    }
  }
  const prepared = label.match(/^(?:small |medium |large )?(lemon|lime|orange)s?,\s*(juiced|zested)$/);
  return prepared ? { fruit: prepared[1] as CitrusFruit, part: prepared[2] === "juiced" ? "juice" : "zest", fruitCount: null, counted: true } : null;
}

export function ingredientLabel(name: string): string {
  const normalized = name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").replace(/\s*,\s*/g, ", ");
  if (garlicForm(normalized)) return "garlic";
  const whole = normalized.match(/^(?:fresh |whole |fresh whole )(lemon|lime|orange)s?$/);
  if (whole) return whole[1];
  const sized = (value: string) => {
    const match = value.match(/^(?:small|medium|large) (.+)$/);
    const food = ingredientAlias(match?.[1] ?? value);
    return match && SIZED_PRODUCE.has(food) ? food : ingredientAlias(value);
  };
  const preparation = normalized.match(/^(.+?), (?:(?:finely|coarsely|roughly|thinly|freshly) )?(?:chopped|diced|minced|sliced|grated|shredded)$/);
  if (preparation) {
    const food = sized(preparation[1]);
    if (PREPARABLE_FOODS.has(food)) return food;
  }
  const citrus = citrusPreparation(normalized);
  if (citrus && !citrus.counted) return citrus.part === "juice" && normalized !== `${citrus.fruit} juice`
    ? `fresh ${citrus.fruit} juice` : `${citrus.fruit} ${citrus.part}`;
  return sized(normalized);
}

// Explicit food families preserve varieties and keep compounds such as rice
// noodles, quinoa flour and fresh egg pasta separate.
const RICE = /^(?:(?:white|brown|basmati|jasmine|arborio|instant|converted|(?:white |brown )?(?:long|short)[- ]grain) )?rice$/;
const QUINOA = /^(?:(?:black|red|white) )?quinoa$/;
const LENTILS = /^(?:(?:red|green|brown) )?lentils?$/;
const SHORT_PASTA = new Set(["penne", "elbow macaroni", "macaroni", "fusilli", "farfalle", "small shells", "ditalini", "orzo", "wagon wheels"]);
const OTHER_PASTA = new Set(["spaghetti", "linguine", "tagliatelle", "fettuccine", "rigatoni", "ziti"]);
const OTHER_UNCOOKED_STAPLES = /^(?:(?:whole wheat |small )?pasta|bulgur|barley|chickpea|(?:black |white |kidney |pinto |navy |cannellini )?beans?)$/;

/** A source can refer to a named variety simply as rice or couscous in a later step. */
export function grainCategory(name: string): "rice" | "couscous" | undefined {
  if (RICE.test(name)) return "rice";
  if (name === "couscous" || name === "instant couscous") return "couscous";
}

function namedPastaShape(label: string): string | undefined {
  const wholeWheat = label.startsWith("whole wheat ");
  const shape = (wholeWheat ? label.slice("whole wheat ".length) : label).replace(/ pasta$/, "");
  const name = shape === "elbows" ? "elbow macaroni" : shape === "wagon wheel" ? "wagon wheels" : shape;
  if (SHORT_PASTA.has(name) || OTHER_PASTA.has(name)) return wholeWheat ? `whole wheat ${name}` : name;
}

/** Source wording that explicitly opens the shape choice, with any preparation attached to the whole list. */
export function pastaShapeChoice(name: string): { name: string; shapes: string[] } | null {
  if (!/pasta/i.test(name)) return null;
  const label = name.trim().toLowerCase().replace(/\s+/g, " ");
  const open = label.match(/^(.+) or (?:other|your favou?rite) pasta$/);
  if (open) {
    const shape = namedPastaShape(open[1]);
    return shape ? { name: "pasta", shapes: [shape] } : null;
  }
  const list = label.match(/^((?:(?:uncooked|dry|dried|raw|cooked) )?pasta)(?:\s*,\s*such as (.+)|\s*\((?:ideally\s+|preferably\s+|suggestion:\s*)(.+)\))$/);
  if (!list) return null;
  const examples = list[2] ?? list[3];
  const shapes = examples.split(/,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+/).map(word => namedPastaShape(word.trim()));
  return shapes.every((shape): shape is string => Boolean(shape)) ? { name: list[1], shapes: [...new Set(shapes)] } : null;
}

/** Matching copy only. Keep the serving or preparation direction on the recipe. */
function matchingFoodLabel(label: string): string {
  if (label === "parmesan") return "parmesan cheese";
  if (label.startsWith("chopped ")) {
    const food = label.slice("chopped ".length);
    if (ingredientAlias(food) === "spring onion") return "spring onion";
  }
  if (label === "any small pasta") return "small pasta";
  const shape = namedPastaShape(label);
  if (shape) return shape;
  if (label.endsWith(", picked through")) {
    const lentils = label.slice(0, -", picked through".length);
    if (LENTILS.test(lentils)) return lentils;
  }
  if (/rinsed|washed/.test(label)) {
    const rinsed = label.match(/^(?:rinsed|washed) (.+)$/) ?? label.match(/^(.+?), (?:rinsed|washed)$/);
    if (rinsed && (LENTILS.test(rinsed[1]) || QUINOA.test(rinsed[1]))) return rinsed[1];
  }
  if (label.includes("cooked")) {
    const served = label.match(/^(?:(?:hot|warm|cold|cooled|chilled) )?cooked(?:,? (?:(?:and|&) )?(?:cooled|chilled))? (.+?)(?:, (?:cooled|chilled))?$/)
      ?? label.match(/^(.+?), cooked(?:,| and| &)? (?:cooled|chilled)$/);
    if (served && (RICE.test(served[1]) || QUINOA.test(served[1]))) return `cooked ${served[1]}`;
  }
  return label;
}

export function ingredientIdentity(name: string) {
  const label = ingredientLabel(name);
  const normalized = pastaShapeChoice(label)?.name ?? matchingFoodLabel(label);
  // Accept only a standalone prefix/suffix; alternatives and preparation prose
  // remain exact names, so "cooked or raw rice" cannot silently lose its choice.
  const prefix = normalized.match(/^(cooked|uncooked|raw|dry|dried)\s+(.+)$/);
  const suffix = normalized.match(/^(.+?)(?:\s*,\s*|\s+)(cooked|uncooked|raw|dry|dried)$/)
    ?? normalized.match(/^(.+?)\s*\((cooked|uncooked|raw|dry|dried)\)$/);
  const state = prefix?.[1] ?? suffix?.[2];
  const stateFood = prefix?.[2] ?? suffix?.[1];
  const base = stateFood ? matchingFoodLabel(ingredientLabel(stateFood)) : normalized;
  if (/\b(?:cooked|uncooked|raw|dry|dried|or|and)\b/.test(base)) return { base: normalized, preparation: "unspecified", key: normalized };
  const staple = Boolean(grainCategory(base)) || QUINOA.test(base) || LENTILS.test(base)
    || Boolean(namedPastaShape(base)) || OTHER_UNCOOKED_STAPLES.test(base);
  if ((state === "dry" || state === "dried") && !staple) return { base: normalized, preparation: "unspecified", key: normalized };
  const preparation = state === "cooked" ? "cooked" : state !== undefined || staple ? "uncooked" : "unspecified";
  const key = preparation === "cooked" ? `cooked ${base}` : preparation === "uncooked" && !staple ? `uncooked ${base}` : base;
  return { base, preparation, key };
}

export function canonicalIngredient(name: string): string {
  return ingredientIdentity(name).key;
}

function chickpeaLabel(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ").replace(/\bgarbanzo beans?\b/g, "chickpeas")
    .replace(/\bchickpeas? \(chickpeas?\)/g, "chickpeas");
}

// A package weight describes the can. It never measures drained contents.
function hasFifteenOunceCanName(label: string, counted = false): boolean {
  return /^(?:canned chickpeas? \(15[- ]?(?:oz\.?|ounces?)\)|chickpeas? \(15[- ]?(?:oz\.?|ounces?) cans?\)|15[- ]?(?:oz\.?|ounces?) cans? (?:of )?chickpeas?)$/.test(label)
    || counted && /^chickpeas? \(15[- ]?(?:oz\.?|ounces?)\)$/.test(label);
}

/** A new pantry entry separates count from package size. Historical entries still need a saved stock measure. */
export function countedChickpeaCans(line: string): Pick<PantryStock, "name" | "measure"> | null {
  if (!/\bcans?\b/i.test(line) || !/chickpea|garbanzo/i.test(line)) return null;
  const counted = chickpeaLabel(line).match(/^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?(?:\s*[¼½¾⅐-⅞])?|[¼½¾⅐-⅞])\s+(.+)$/);
  if (!counted) return null;
  const count = parseMeasure(counted[1]);
  if (count?.dimension !== "count") return null;
  const label = counted[2].replace(/^\(([^()]+)\)\s+(cans?\b)/, "$1 $2")
    .replace(/^(cans?)\s+\(([^()]+)\)\s+/, "$2 $1 ");
  const contents = label.match(/^cans?\s+(?:of\s+)?((?:canned )?chickpeas?\s*\([^)]+\))$/)?.[1];
  if (!hasFifteenOunceCanName(label) && !(contents && hasFifteenOunceCanName(contents, true))) return null;
  return { name: CHICKPEA_CAN_NAME, measure: `${counted[1]} ${count.quantity === 1 ? "can" : "cans"}` };
}

/** Keep the preparation written on the batch, even when its general staple key is shared. */
export function chickpeaBatchForm(name: string): ChickpeaForm | "unidentified" | null {
  if (!/chickpea|garbanzo/i.test(name)) return null;
  const label = chickpeaLabel(name);
  if (/^chickpeas?$/.test(label)) return "unidentified";
  const prepared = label.replace(/,\s*(?:rinsed and drained|drained and rinsed|drained)$/, "");
  if (hasFifteenOunceCanName(prepared) || /^(?:canned chickpeas?|cans? of chickpeas?)$/.test(prepared)) return "canned";
  if (/^cooked chickpeas?$/.test(prepared)) return "cooked";
  const match = label.match(/^(dry|dried|uncooked|cooked) chickpeas?$/)
    ?? label.match(/^chickpeas?,? (dry|dried|uncooked|cooked)$/)
    ?? label.match(/^chickpeas? \((dry|dried|uncooked|cooked)\)$/);
  if (!match) return null;
  return match[1] === "cooked" ? "cooked" : "dry";
}

export function isLooseChickpeaStock(stock: string | Pick<PantryStock, "name" | "measure">): boolean {
  const form = chickpeaBatchForm(typeof stock === "string" ? stock : stock.name);
  return form !== null && form !== "canned" && (typeof stock === "string" || !/(?:^|[^a-z])cans?\b/i.test(stock.measure));
}

export function chickpeaCanSize(stock: string | Pick<PantryStock, "name" | "measure">): "15 oz" | "unspecified" | null {
  const name = typeof stock === "string" ? stock : stock.name;
  if (!/chickpea|garbanzo/i.test(name)) return null;
  const label = chickpeaLabel(name).replace(/,\s*(?:rinsed and drained|drained and rinsed|drained)$/, "");
  const measure = typeof stock === "string" ? "" : stock.measure;
  const canCountNote = /\bcans?\b/i.test(measure);
  if (canCountNote) {
    const sizes = measure.match(/[\d¼½¾⅐-⅞./]+[-\s]*(?:(?:fl(?:uid)?\.?\s*)?(?:oz\.?|ounces?)|grams?|g|kg|lbs?|pounds?|ml|lit(?:er|re)s?)\b/gi);
    if (sizes?.some(size => !/^15[-\s]*(?:oz\.?|ounces?)$/i.test(size))) return null;
  }
  if (hasFifteenOunceCanName(label, canCountNote) || countedChickpeaCans(label)) return "15 oz";
  if (canCountNote && /^(?:canned )?chickpeas?$/.test(label) && countedChickpeaCans(`${measure} chickpeas`)) return "15 oz";
  if (/^(?:canned chickpeas?|cans? of chickpeas?)$/.test(label)
    || canCountNote && beanCanLabel(name)?.variety === "chickpea") return "unspecified";
  return null;
}

/** Broader recipe requirements this specific shape can fill in its current cooking state. */
export function pastaRequirementKeys(stockKey: string): string[] {
  const cooked = stockKey.startsWith("cooked ");
  const variety = cooked ? stockKey.slice(7) : stockKey;
  const shape = variety.replace(/^whole wheat /, "");
  const prefix = cooked ? "cooked " : "";
  if (SHORT_PASTA.has(shape)) return [prefix + "small pasta", prefix + "pasta"];
  return variety === "whole wheat pasta" || shape === "small pasta" || OTHER_PASTA.has(shape) ? [prefix + "pasta"] : [];
}

export function pastaFitsShape(requirementKey: string, stockKey: string): boolean {
  return pastaRequirementKeys(stockKey).includes(requirementKey);
}

/** A specified batch of prepared juice also supplies an ordinary juice requirement. */
export function genericCitrusJuiceFromStock(name: string): string | null {
  if (!/juice/i.test(name)) return null;
  const match = canonicalIngredient(name).match(/^(?:bottled|fresh) (lemon|lime|orange) juice$/);
  return match ? `${match[1]} juice` : null;
}

/** A counted can can be rinsed or drained. Keep its variety and the availability of its liquid. */
export function beanCanLabel(name: string) {
  if (!/bean|chickpea/i.test(name)) return null;
  const label = name.trim().toLowerCase().replace(/\s+/g, " ")
    .replace(/^(rinsed and drained|drained and rinsed|undrained|drained|rinsed) (.+)$/, "$2, $1");
  const [food, preparation, extra] = chickpeaLabel(label).split(/\s*,\s*/);
  const sizedCan = hasFifteenOunceCanName(food);
  const sized = hasFifteenOunceCanName(food, true);
  const beanLabel = sized ? [sizedCan ? "canned chickpeas" : "chickpeas", preparation].filter(Boolean).join(", ") : label;
  if (sized && extra !== undefined) return null;
  const match = beanLabel.match(/^(canned )?((?:black|white|(?:red )?kidney|pinto|navy|cannellini|garbanzo|adzuki) beans?|chickpeas?)(?:\s*,\s*(undrained|with liquid|drained|rinsed|rinsed and drained|drained and rinsed))?$/);
  if (!match) return null;
  const variety = match[2].replace(/s$/, "").replace(/^garbanzo bean$/, "chickpea");
  const drained = /^(?:drained|rinsed)/.test(match[3] ?? "");
  return { variety, drained, sized, canned: Boolean(match[1]) || match[3] === "with liquid" || match[3] === "undrained" };
}

/** A can-counted bean and its loose dry counterpart are separate pantry requirements. */
export function pantryIdentityForMeasure(name: string, dimension: string | undefined, key = canonicalIngredient(name)): string {
  return dimension === "count:can" && beanCanLabel(name) ? `can:${key}` : key;
}

/** Matches suitability at can count. The allocator checks the stock's actual dimension and amount. */
export function matchesBeanCan(requiredName: string, requiredDimension: string | undefined,
  stock: Pick<PantryStock, "name" | "measure"> | string): boolean {
  if (requiredDimension !== "count:can") return false;
  const required = beanCanLabel(requiredName);
  const available = required && beanCanLabel(typeof stock === "string" ? stock : stock.name);
  return Boolean(required && available && required.variety === available.variety && (required.drained || !available.drained)
    && (!required.sized || available.sized)
    && (available.canned || typeof stock !== "string" && parseMeasure(stock.measure)?.dimension === "count:can"));
}
