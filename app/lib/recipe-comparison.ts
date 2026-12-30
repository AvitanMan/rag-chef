import { dateLabel } from "./date-label";
import type { PlannedMeal } from "./kitchen-types";
import { instructionSections } from "./recipe-instructions";
import type { Recipe } from "./recipe-types";

export interface RecipeDifference {
  kind: "ingredient" | "servings" | "method" | "instruction" | "note";
  label: string;
  before: string | null;
  after: string | null;
}

export interface RecipeComparison {
  saved: Recipe;
  current: Recipe;
  changes: RecipeDifference[];
}

// Align ordered lines by the fewest insertions, removals and edits. Adding a
// step or an entire method shouldn't mark all following directions as changed.
// Recipe snapshots are bounded to 300 instructions and 200 ingredients.
function* align(before: string[], after: string[]) {
  const n = before.length, m = after.length;
  const costs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n || j === m) costs[i][j] = (n - i) + (m - j);
      else if (before[i] === after[j]) costs[i][j] = costs[i + 1][j + 1];
      else costs[i][j] = 1 + Math.min(costs[i + 1][j + 1], costs[i + 1][j], costs[i][j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && costs[i][j] === costs[i + 1][j + 1] + Number(before[i] !== after[j])) {
      yield { number: j + 1, left: i++, right: j++ };
    } else if (i < n && costs[i][j] === 1 + costs[i + 1][j]) {
      yield { number: i + 1, left: i++, right: null };
    } else {
      yield { number: j + 1, left: null, right: j++ };
    }
  }
}

function ingredientAmounts(recipe: Recipe) {
  const grouped = new Map<string, string[]>();
  for (const { name, measure } of recipe.ingredients) {
    const amounts = grouped.get(name) ?? [];
    amounts.push(measure.trim() || "Amount not specified");
    grouped.set(name, amounts);
  }
  return grouped;
}

function yieldLabel(recipe: Recipe) {
  if (recipe.servings === undefined) return "Not specified";
  return recipe.servings + (recipe.servings === 1 ? " serving" : " servings");
}

/** Approval comes from the current Kitchen catalog lookup. A saved copy,
 * a search result or a matching ID alone cannot grant access to a version. */
export function compareRecipeVersions(saved: Recipe | null, current: Recipe | null | undefined, approved: boolean): RecipeComparison | null {
  if (approved !== true || !saved || !current || current.id !== saved.id || !current.source?.name || !current.sourceUrl) return null;
  const changes = cookingChanges(saved, current);
  return changes.length ? { saved, current, changes } : null;
}

/** A selection or a copy can tell us to stop, but cannot authorize or preview a catalog update. */
export function recipePlacementProblem(saved: PlannedMeal | undefined, candidate: Recipe | null): string | null {
  if (!saved?.recipe || !candidate || candidate.id !== saved.recipeId || !cookingChanges(saved.recipe, candidate).length) return null;
  return `The recipe saved for ${dateLabel(saved.date)} has different cooking details. Open it in Plan, then choose View saved dinner and Compare with catalog.`;
}

function cookingChanges(saved: Recipe, current: Recipe): RecipeDifference[] {
  const changes: RecipeDifference[] = [];
  function change(kind: RecipeDifference["kind"], label: string, before: string | null, after: string | null) {
    if (before !== after) changes.push({ kind, label, before, after });
  }
  function lines(kind: RecipeDifference["kind"], label: string, before: string[], after: string[]) {
    for (const { number, left, right } of align(before, after)) {
      const title = kind !== "ingredient" ? label + " " + number
        : before.length > 1 || after.length > 1 ? label + " · Entry " + number : label;
      change(kind, title, left === null ? null : before[left], right === null ? null : after[right]);
    }
  }

  change("servings", "Recipe yield", yieldLabel(saved), yieldLabel(current));
  const oldAmounts = ingredientAmounts(saved), newAmounts = ingredientAmounts(current);
  for (const name of new Set([...oldAmounts.keys(), ...newAmounts.keys()])) {
    lines("ingredient", name, oldAmounts.get(name) ?? [], newAmounts.get(name) ?? []);
  }

  const previous = instructionSections(saved), latest = instructionSections(current);
  for (const { number, left, right } of align(previous.map(m => m.title), latest.map(m => m.title))) {
    const from = left === null ? null : previous[left], to = right === null ? null : latest[right];
    const method = "Method " + number;
    change("method", method, from?.title ?? null, to?.title ?? null);
    const title = from && to && from.title !== to.title ? method : to?.title ?? from!.title;
    lines("instruction", title + " · Step", from?.steps ?? [], to?.steps ?? []);
  }
  // The intro is card copy. Other source notes can supply times or preparation advice.
  const notes = (recipe: Recipe) => (recipe.sourceNotes ?? []).filter(note => !note.startsWith("About this dish: "));
  lines("note", "Source note", notes(saved), notes(current));
  return changes;
}
