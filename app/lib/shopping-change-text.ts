import { formatMeasure, parseMeasure, type ShoppingDelta } from "./quantities";

export function shoppingChangeText(row: ShoppingDelta) {
  if (row.needsReview) return `${row.name} needs review`;
  const unit = parseMeasure(row.after ?? row.before ?? "")?.unit;
  const zero = unit ? formatMeasure(0, unit) : "none";
  return `${row.name} · ${row.before ?? zero} → ${row.after ?? zero}`;
}
