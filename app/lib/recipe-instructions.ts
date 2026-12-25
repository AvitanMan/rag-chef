import type { Recipe } from "./recipe-types";

/** Cosmetic display normalization only; canonical source evidence stays intact. */
export function cookingStepText(value: string): string {
  return value.trim().replace(/^(?:step\s+)?\d+[.)]\s+/i, "").trim();
}

export function requestedCookingStep(query: string): number | undefined {
  const match = /\b(?:step|direction|instruction)\s*#?\s*(\d{1,3})\b/i.exec(query);
  return match ? Number(match[1]) : undefined;
}

/** An imperative ending in "instructions" or "method" is still a source step. */
export function isCookingMethodHeading(value: string): boolean {
  const heading = cookingStepText(value).replace(/:$/, "").trim();
  return /^(?:instant pot|pressure cooker|stove ?top|oven|slow cooker|air fryer|grill|hob)(?:\s+(?:instructions?|directions?|method))?$/i.test(heading)
    || /^(?:(?:main|alternate|alternative|original) )?method$/i.test(heading);
}

export function defaultInstructionTitle(title: string): string {
  const value = title.toLowerCase();
  if (/instant pot|pressure cooker/.test(value)) return "Instant Pot";
  if (/slow cooker|crockpot/.test(value)) return "Slow cooker";
  if (/air fryer/.test(value)) return "Air fryer";
  return "Main method";
}

function instructionHeading(value: string): string {
  return (
    value
      .trim()
      .replace(/:$/, "")
      .replace(/\s+(?:instructions?|directions?)$/i, "")
      .trim() || "Alternate method"
  );
}

type InstructionSection<T> = { title: string; steps: T[] };

// Headings and placeholders affect visible numbering. Evidence still uses the
// original positions in the source, including the lines we skip for display.
function parseSections<T>(
  instructions: string[], title: string,
  direction: (text: string, raw: string, index: number, number: number) => T,
): InstructionSection<T>[] {
  const sections: InstructionSection<T>[] = [];
  let current: InstructionSection<T> = { title, steps: [] };
  for (const [index, raw] of instructions.entries()) {
    const text = cookingStepText(raw);
    if (!text || /^(?:step\s*#?\s*\d+|instructions?|directions?)\s*[:.)-]?$/i.test(text)) continue;
    if (isCookingMethodHeading(text)) {
      current = { title: instructionHeading(text), steps: [] };
      continue;
    }
    if (!current.steps.length) sections.push(current);
    current.steps.push(direction(text, raw, index, current.steps.length + 1));
  }
  return sections;
}

export function instructionSections(recipe: Pick<Recipe, "title" | "instructions">): InstructionSection<string>[] {
  return parseSections(recipe.instructions, defaultInstructionTitle(recipe.title), text => text);
}

export type SourceDirection = { evidenceId: string; number: number; text: string };

function recipeMethods(recipe: Pick<Recipe, "instructions">): SourceDirection[][] {
  return parseSections(recipe.instructions, "", (_text, raw, index, number) => ({
    evidenceId: `S${index + 1}`, number, text: raw,
  })).map(section => section.steps);
}

/** Older clients send the raw source ID without a visible method number. */
export function sourceMethodStep(recipe: Pick<Recipe, "instructions">, evidenceId: string): SourceDirection | undefined {
  return recipeMethods(recipe).flat().find(step => step.evidenceId === evidenceId);
}

/** Keep source IDs alongside visible step numbers. Discussion without a
 * selected method can use its directions only when there is a single method. */
export function methodDirections(recipe: Pick<Recipe, "instructions">, focus?: SourceDirection | null): SourceDirection[] {
  const methods = recipeMethods(recipe);
  if (!focus) return methods.length === 1 ? methods[0] : [];
  return methods.find(steps => {
    const candidate = steps[focus.number - 1];
    return candidate?.evidenceId === focus.evidenceId && candidate.text === focus.text;
  }) ?? [];
}
