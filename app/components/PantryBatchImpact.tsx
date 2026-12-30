import { dateLabel } from "../lib/date-label";
import type { PantryStock } from "../lib/kitchen-types";
import { previewPantryBatch } from "../lib/pantry-previews";
import { formatMeasure, parseMeasure, type ShoppingDelta } from "../lib/quantities";
import type { PreviewKitchen } from "../lib/use-pantry-preview";

export type BatchPreview = { kitchen: PreviewKitchen; week: string; today: string };

function changes(rows: ShoppingDelta[]) {
  return rows.map(row => {
    if (row.needsReview) return `${row.name} needs review`;
    const unit = parseMeasure(row.after ?? row.before ?? "")?.unit;
    const zero = unit ? formatMeasure(0, unit) : "none";
    return `${row.name} · ${row.before ?? zero} → ${row.after ?? zero}`;
  }).join(", ");
}

export function PantryBatchImpact({ preview, draft }: { preview: BatchPreview; draft: PantryStock }) {
  const { kitchen: { state }, week, today } = preview;
  const { reservations, shopping, needsReview } = previewPantryBatch(state.pantry, Object.values(state.meals), week, today, draft);
  const affected = reservations.filter(row => row.changes.length);
  if (!reservations.length) return null;
  return <section className="pantry-impact" aria-label="Dinner impact" aria-live="polite">
    <strong>Weekly Shopping · {dateLabel(week)}</strong>
    <p>{shopping.length ? changes(shopping) : "No change to the weekly list."}</p>
    {affected.map(row => <p key={row.date}><strong>{dateLabel(row.date)} · {row.title}</strong><br />
      {row.reserved && <>{row.reserved} reserved from this batch. </>}To buy · {changes(row.changes)}</p>)}
    {needsReview && <p>Check the amounts before shopping. Some quantities are uncertain.</p>}
  </section>;
}
