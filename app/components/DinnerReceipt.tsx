import { dateLabel } from "../lib/date-label";
import type { PlannedMeal } from "../lib/kitchen-types";
import { pantryDeductionAmounts } from "../lib/pantry-browser";
import { pantryLocationLabel } from "../lib/pantry-location";

export function DinnerReceipt({ meal }: { meal: PlannedMeal }) {
  return <>
    <p role="status">Cooked. Your shopping list is up to date.</p>
    {meal.completion?.deductions.length ? <details className="pantry-receipt">
      <summary>Pantry changes <span>{meal.completion.deductions.length} {meal.completion.deductions.length === 1 ? "batch" : "batches"}</span></summary>
      <ul aria-label="Recorded pantry changes">{meal.completion.deductions.map(item => {
        const { used, left } = pantryDeductionAmounts(item);
        return <li key={item.pantryId}>
          <strong>{item.name || "Pantry batch"}</strong>
          {item.location && <small>{pantryLocationLabel(item.location)}</small>}
          {item.useBy && <small>Use by <time dateTime={item.useBy}>{dateLabel(item.useBy, { month: "short", day: "numeric", year: "numeric" })}</time></small>}
          <p>{used ? `Used ${used}` : `Before cooking: ${item.before}`}. {left} left after cooking.</p>
        </li>;
      })}</ul>
    </details> : <p className="quantity-note">{meal.completion ? "No pantry amounts were deducted." : "Pantry changes weren’t recorded."}</p>}
  </>;
}
