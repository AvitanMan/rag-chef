import type { ShoppingItem } from "./quantities";
import { addDateDays } from "./kitchen-state";

export interface ShoppingDinner { title: string; date: string }

export function citrusChecks(item: ShoppingItem) {
  return item.sources?.filter(source => source.citrusReview?.status === "check") ?? [];
}

export function checkBeforeBuying(item: ShoppingItem): boolean {
  return Boolean(item.checkPastaShape) || citrusChecks(item).length > 0
    || Boolean(item.sources?.some(({ chickpeaReview }) => chickpeaReview && (!chickpeaReview.form || chickpeaReview.bareBatches.length > 0)));
}

/** Uses the displayed shortages; never recalculates amounts or records purchases. */
export function shoppingListText(items: ShoppingItem[], week: string, dinner?: ShoppingDinner): string {
  const lines = items.map(item => {
    const pending = item.sources?.find(source => source.chickpeaReview && !source.chickpeaReview.form);
    if (pending) return `- Choose chickpea form for ${pending.date} · ${item.measure}`;
    const checks = citrusChecks(item);
    const warnings = checks.length ? item.notes.filter(note => note !== item.preparationNote)
      : [item.preparationNote, item.needsReview ? (item.preparationNote ? "Review preparation" : "Review amount") : "", ...item.notes].filter(Boolean);
    const unidentified = item.sources?.find(source => source.chickpeaReview?.bareBatches.length)?.chickpeaReview;
    if (unidentified) {
      warnings.push(unidentified.form === "canned" ? "Check the size on your chickpea cans and how many you have before buying."
        : `Check whether your unlabeled pantry chickpeas are ${unidentified.form} before buying.`);
    }
    if (dinner && item.mealDates.length > 1) warnings.push(`Shared weekly total for ${item.mealDates.join(", ")}`);
    const prefix = checks.length ? `Check your ${checks[0].citrusReview!.fruit}s before buying · ` : "";
    for (const source of checks) {
      const lines = source.citrusReview!.lines.filter(line => line.ingredientIndexes.some(index => source.ingredientIndexes.includes(index)));
      warnings.push(`${source.date} · ${lines.map(line => `${line.remaining} ${line.name}`).join(", ")}`);
    }
    return `- ${prefix}${item.name}: ${item.measure || "Amount unknown"}${warnings.length ? `\n  ${[...new Set(warnings)].join(" · ")}` : ""}`;
  });
  const heading = [`Shopping list · ${week} – ${addDateDays(week, 6)}`];
  if (dinner) heading.push(`For this dinner · ${dinner.title} · ${dinner.date}`, "Weekly totals for items used by this dinner");
  return [...heading, "Unchecked items only", "", ...lines].join("\n");
}
