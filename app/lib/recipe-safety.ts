import type { RecipeIngredient } from "./recipe-types";

// Preserve the Chef's conservative ingredient-text exclusions. These are not
// allergy certification and cannot detect cross-contact or missing source data.
const ALLERGY_GROUPS: Array<{ labels: string[]; terms: string[] }> = [
  { labels: ["dairy", "milk", "lactose"], terms: ["milk", "cream", "butter", "cheese", "whey", "casein", "yogurt", "yoghurt", "ghee", "lactose", "mozzarella", "parmesan", "parmigiano", "pecorino", "feta", "ricotta", "cheddar", "paneer", "buttermilk", "mascarpone", "brie", "gorgonzola"] },
  { labels: ["egg", "eggs"], terms: ["egg", "eggs", "mayonnaise", "meringue", "albumen"] },
  { labels: ["peanut", "peanuts"], terms: ["peanut", "peanuts", "groundnut", "groundnuts"] },
  { labels: ["tree nut", "tree nuts"], terms: ["nut", "nuts", "almond", "almonds", "walnut", "walnuts", "cashew", "cashews", "pistachio", "pistachios", "pecan", "pecans", "hazelnut", "hazelnuts", "macadamia", "brazil nut", "pine nut", "marzipan"] },
  { labels: ["gluten"], terms: ["gluten", "wheat", "flour", "barley", "rye", "spelt", "semolina", "couscous", "breadcrumbs", "bread crumbs", "bread", "pasta", "farfalle", "ziti", "penne", "macaroni", "spaghetti", "fettuccine", "lasagne", "lasagna", "orzo", "gnocchi", "soy sauce", "seitan", "bulgur", "bulghur", "udon"] },
  { labels: ["wheat"], terms: ["wheat", "flour", "semolina", "couscous", "breadcrumbs", "bread crumbs", "bread", "pasta", "farfalle", "ziti", "penne", "macaroni", "spaghetti", "fettuccine", "lasagne", "lasagna", "orzo", "gnocchi", "soy sauce", "seitan", "bulgur", "bulghur", "udon"] },
  { labels: ["soy", "soya"], terms: ["soy", "soya", "tofu", "tempeh", "edamame", "miso", "tamari", "soy sauce"] },
  { labels: ["sesame"], terms: ["sesame", "tahini"] },
  { labels: ["fish"], terms: ["fish", "salmon", "tuna", "cod", "anchovy", "anchovies", "sardine", "sardines", "trout", "haddock", "halibut", "tilapia", "fish sauce", "worcestershire"] },
  { labels: ["shellfish", "crustacean", "mollusc"], terms: ["shellfish", "shrimp", "prawn", "prawns", "crab", "lobster", "clam", "clams", "mussel", "mussels", "oyster", "oysters", "scallop", "scallops", "crayfish", "squid", "octopus"] },
  { labels: ["mustard"], terms: ["mustard"] },
  { labels: ["celery"], terms: ["celery", "celeriac"] },
];

export function normalizeIngredientText(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function containsIngredientTerm(haystack: string, term: string): boolean {
  const needle = normalizeIngredientText(term);
  return Boolean(needle) && ` ${haystack} `.includes(` ${needle} `);
}

export function matchedRecipeAllergies(recipe: { ingredients: RecipeIngredient[]; allergens?: string[] }, allergies: string[]): string[] {
  if (!allergies.length) return [];
  const text = [...recipe.ingredients.map((item) => item.name), ...(recipe.allergens ?? [])].map(ingredientTermIdentity).join(" | ");
  return allergies.filter((raw) => {
    const allergy = normalizeIngredientText(raw).replace(/\b(?:allergy|allergies|allergic|intolerance|intolerant|to)\b/g, " ").replace(/\s+/g, " ").trim();
    if (!allergy) return false;
    return allergyTerms(allergy).some((term) => containsIngredientTerm(text, ingredientTermIdentity(term)));
  });
}

function allergyTerms(label: string): string[] {
  // Keep the existing tree-nut warnings for this specific label. The generic
  // "nut" fallback below would also block peanut-only ingredient lists.
  if (/^pine ?nuts?$/.test(label)) return allergyTerms("tree nut");
  const group = ALLERGY_GROUPS.find(({ labels }) => labels.some((name) => label === name || containsIngredientTerm(label, name)));
  if (group) return group.terms;
  // An unspecified nut allergy conservatively covers both families. Explicit
  // tree-nut and peanut labels retain their separate ingredient boundaries.
  if (["nut", "nuts"].some((name) => containsIngredientTerm(label, name))) return [...allergyTerms("peanut"), ...allergyTerms("tree nut")];
  return [label];
}

const EXCLUSION_FAMILIES: Record<string, string[]> = {
  tomato: ["tomato", "tomatoes", "marinara", "passata", "ketchup"],
  pasta: ["pasta", "noodle", "noodles", "penne", "ziti", "spaghetti", "macaroni", "farfalle", "fettuccine", "linguine", "lasagna", "lasagne", "orzo", "udon", "tagliatelle", "rigatoni", "fusilli"],
  cheese: ["cheese", "mozzarella", "parmesan", "parmigiano", "pecorino", "feta", "ricotta", "cheddar", "paneer", "mascarpone", "brie", "gorgonzola"],
  dairy: allergyTerms("dairy"),
  egg: allergyTerms("egg"),
  peanut: allergyTerms("peanut"),
  nuts: allergyTerms("nuts"),
  "tree nut": allergyTerms("tree nut"),
  "tree nuts": allergyTerms("tree nuts"),
  gluten: allergyTerms("gluten"),
  wheat: allergyTerms("wheat"),
  soy: allergyTerms("soy"),
  fish: allergyTerms("fish"),
  shellfish: allergyTerms("shellfish"),
  sesame: allergyTerms("sesame"),
};
const INGREDIENT_PLURALS: Record<string, string> = {
  tomatoes: "tomato", onions: "onion", mushrooms: "mushroom", eggs: "egg", potatoes: "potato",
  carrots: "carrot", beans: "bean", chickpeas: "chickpea", peppers: "pepper", cheeses: "cheese",
  peanuts: "peanut", groundnuts: "groundnut", walnuts: "walnut", almonds: "almond", cashews: "cashew",
  pistachios: "pistachio", pecans: "pecan", hazelnuts: "hazelnut", macadamias: "macadamia", nut: "nuts",
  pinenut: "pine nuts", pinenuts: "pine nuts",
  anchovies: "anchovy", sardines: "sardine", prawns: "prawn", clams: "clam", mussels: "mussel",
  oysters: "oyster", scallops: "scallop",
};

function ingredientTermIdentity(text: string): string {
  return normalizeIngredientText(text).split(" ").map((word) => Object.hasOwn(INGREDIENT_PLURALS, word) ? INGREDIENT_PLURALS[word] : word).join(" ");
}

/** Request exclusions are separate from saved allergies and never certify suitability. */
export function matchedRecipeIngredientExclusions(recipe: { ingredients: RecipeIngredient[]; title?: string }, exclusions: string[]): string[] {
  const names = recipe.ingredients.map((ingredient) => ingredientTermIdentity(ingredient.name));
  return exclusions.filter((raw) => {
    const identity = ingredientTermIdentity(raw);
    if (identity && recipe.title && ingredientTermIdentity(recipe.title) === identity) return true;
    const terms = EXCLUSION_FAMILIES[identity] ?? [identity];
    const checkedNames = identity === "dairy" ? names.map((name) => name
      .replace(/\b(?:coconut|soy|soya|oat|almond|rice|cashew|plant based) (?:milk|cream)\b/g, "")
      .replace(/\b(?:peanut|almond|cashew|apple|cocoa|vegan|plant based) butter\b/g, "")
      .replace(/\b(?:vegan|dairy free|plant based) (?:cheese|yogurt|yoghurt|cream|milk)\b/g, "")) : names;
    return terms.some((term) => checkedNames.some((name) => containsIngredientTerm(name, ingredientTermIdentity(term))));
  });
}
