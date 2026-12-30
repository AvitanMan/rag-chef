export interface ParsedMeasure {
  quantity: number;
  unit: string;
  dimension: string;
}

export const GRAMS_PER_OUNCE = 28.349523125;
export const MILLILITERS_PER_CUP = 240;

type UnitDefinition = { unit: string; dimension: string; factor: number };
const UNITS: Record<string, UnitDefinition> = {};

function addUnits(names: string[], unit: string, dimension: string, factor = 1) {
  for (const name of names) UNITS[name] = { unit, dimension, factor };
}

addUnits(["g", "gr", "gram", "grams", "gramme", "grammes"], "g", "mass");
addUnits(["kg", "kilogram", "kilograms", "kilogramme", "kilogrammes"], "g", "mass", 1000);
addUnits(["mg", "milligram", "milligrams"], "g", "mass", 0.001);
addUnits(["oz", "ounce", "ounces"], "g", "mass", GRAMS_PER_OUNCE);
addUnits(["lb", "lbs", "pound", "pounds"], "g", "mass", 453.59237);
addUnits(["ml", "milliliter", "milliliters", "millilitre", "millilitres"], "ml", "volume");
addUnits(["l", "liter", "liters", "litre", "litres"], "ml", "volume", 1000);
// Explicit culinary volume conventions; no density-based volume/mass conversion.
addUnits(["tsp", "teaspoon", "teaspoons"], "ml", "volume", 5);
addUnits(["tbsp", "tbs", "tablespoon", "tablespoons"], "ml", "volume", 15);
addUnits(["cup", "cups"], "ml", "volume", MILLILITERS_PER_CUP);
addUnits(["fl oz", "fluid ounce", "fluid ounces"], "ml", "volume", 29.5735295625);
addUnits(["", "count", "unit", "units", "piece", "pieces", "item", "items", "whole"], "count", "count");

const COUNT_UNITS = ["can", "clove", "slice", "bunch", "packet", "jar", "bottle", "stalk", "sprig", "head", "pinch", "egg"];
for (const unit of COUNT_UNITS) {
  const plural = unit === "bunch" ? "bunches" : unit === "pinch" ? "pinches" : `${unit}s`;
  addUnits([unit, plural], unit, `count:${unit}`);
}

const FRACTIONS: Record<string, string> = {
  "¼": "1/4", "½": "1/2", "¾": "3/4", "⅐": "1/7", "⅑": "1/9", "⅒": "1/10",
  "⅓": "1/3", "⅔": "2/3", "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5",
  "⅙": "1/6", "⅚": "5/6", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8",
};

export function cleanNumber(value: number): number {
  return Math.abs(value) < 1e12 ? Math.round(value * 1e9) / 1e9 : value;
}

/** Keep stored balances parseable at their full precision, including small fractions. */
export function storedQuantity(quantity: number): string {
  return cleanNumber(Math.max(0, quantity)).toFixed(9).replace(/\.?0+$/, "") || "0";
}

function fraction(text: string): number {
  const [numerator, denominator] = text.split("/").map(Number);
  return denominator > 0 ? numerator / denominator : NaN;
}

export function parseMeasure(text: string): ParsedMeasure | null {
  const normalized = text
    .replace(/[¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (part) => ` ${FRACTIONS[part]}`)
    .normalize("NFKC")
    .replace(/⁄/g, "/")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const match = normalized.match(/^(?:(\d+)\s+(\d+\s*\/\s*\d+)|(\d+\s*\/\s*\d+)|(\d+(?:\.\d+)?|\.\d+))\s*([a-z ]*\.?)$/);
  if (!match) return null;
  const quantity = match[1] !== undefined
    ? Number(match[1]) + fraction(match[2])
    : match[3] !== undefined ? fraction(match[3]) : Number(match[4]);
  const definition = UNITS[match[5].replace(/\.$/, "").trim()];
  if (!definition || !Number.isFinite(quantity) || quantity < 0) return null;
  const normalizedQuantity = quantity * definition.factor;
  if (!Number.isFinite(normalizedQuantity)) return null;
  return { quantity: cleanNumber(normalizedQuantity), unit: definition.unit, dimension: definition.dimension };
}

export function displayQuantity(quantity: number): string {
  return String(Number(Math.max(0, quantity).toFixed(6)));
}

export function formatMeasure(quantity: number, unit: string, format = displayQuantity): string {
  const amount = format(Number.isFinite(quantity) ? quantity : 0);
  if (unit === "count") return amount;
  if (unit === "g" || unit === "ml") return `${amount} ${unit}`;
  const plural = unit === "bunch" ? "bunches" : unit === "pinch" ? "pinches" : `${unit}s`;
  return `${amount} ${Number(amount) === 1 ? unit : plural}`;
}

export const amountPattern = "(?:\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?(?:\\s*[¼½¾⅓⅔⅛⅜⅝⅞])?|[¼½¾⅓⅔⅛⅜⅝⅞])";
const measuredUnits = Object.keys(UNITS).filter(name => ["mass", "volume"].includes(UNITS[name].dimension)).join("|");
export const unitAmountPattern = `${amountPattern}\\s*(?:${measuredUnits})\\.?`;
