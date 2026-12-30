import { dateLabel } from "../lib/date-label";
import { useMemo } from "react";
import { cookingReceipt, type CookingReceipt } from "../lib/cooking-receipt";
import type { KitchenState, PlannedMeal } from "../lib/kitchen-types";
import { pantryDeductionAmounts } from "../lib/pantry-browser";
import { pantryLocationLabel } from "../lib/pantry-location";

type OpenShopping = (meal: PlannedMeal) => void;

function NextDinner({ next, checked, shop }: {
  next: NonNullable<CookingReceipt["next"]>; checked: KitchenState["shoppingChecked"]; shop: OpenShopping;
}) {
  const { meal, dinner, recorded, weekly, hasIngredients } = next;
  return <section id="next-dinner" className="next-dinner" aria-label="Next dinner">
    <p>Next dinner</p>
    <h3 tabIndex={-1}>{meal.title} · <time dateTime={meal.date}>{dateLabel(meal.date)}</time></h3>
    {recorded.length > 0 && <p className="quantity-note">In Pantry now · {recorded.map(row => row.name + " " + row.measure).join(", ")}</p>}
    {!hasIngredients ? <p>Check the recipe ingredients before shopping.</p>
      : !dinner.length ? <p>Covered by the pantry.</p>
      : <>
        <ul aria-label="Still needed for this dinner">{dinner.map(row => <li key={row.key}>
          <strong>{row.name} · {row.measure}</strong> {row.needsReview ? "to review" : "still needed"}
        </li>)}</ul>
        {weekly.length > 0 && <>
          <p className="quantity-note">Weekly total · {weekly.map(row =>
            row.name + " " + row.measure + (row.needsReview ? " (check amount)" : checked[row.key] ? " (marked bought)" : " to buy")
          ).join(", ")}</p>
          <button type="button" className="primary-button" onClick={() => shop(meal)}>Shop for {meal.title}</button>
        </>}
      </>}
  </section>;
}

export function DinnerReceipt({ meal, kitchen, today, shopNext }: {
  meal: PlannedMeal; kitchen: KitchenState; today: string; shopNext: OpenShopping;
}) {
  const receipt = useMemo(() => cookingReceipt(kitchen, meal, today), [kitchen, meal, today]);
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
    {receipt?.next && <NextDinner next={receipt.next} checked={kitchen.shoppingChecked} shop={shopNext} />}
  </>;
}
