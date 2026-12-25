"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { CitrusFruit, PlannedMeal } from "../lib/kitchen-types";
import { citrusPreparation, parseMeasure, type CitrusReview } from "../lib/quantities";
import { Modal } from "./Modal";

export type SaveCitrusChoice = (review: Pick<CitrusReview, "fruit" | "basis">, count: number | null | "remove") => boolean;

export function fruitCount(fruit: CitrusFruit, count: number) {
  return `${count} ${fruit}${count === 1 ? "" : "s"}`;
}

function RequirementLines({ review }: { review: CitrusReview }) {
  return <ul className="citrus-requirements">{review.lines.map(line => {
    const required = parseMeasure(line.required);
    const remaining = parseMeasure(line.remaining);
    const partlyCovered = required && remaining && required.dimension === remaining.dimension && remaining.quantity < required.quantity;
    return <li key={line.ingredientIndexes.join(",")}>
      <strong>{line.name}</strong>{line.required && ` · ${line.required}`}
      {partlyCovered && <small>{remaining.quantity > 0 ? `${line.remaining} still needed after pantry stock.` : "Covered by pantry stock."}</small>}
    </li>;
  })}</ul>;
}

function CitrusForm({ meal, review, save }: {
  meal: PlannedMeal; review: CitrusReview; save: SaveCitrusChoice;
}) {
  const { fruit, availableCount, hasUncounted } = review;
  const [value, setValue] = useState(review.count === null ? "" : String(review.count));
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const canConfirm = hasUncounted || (availableCount > 0 && availableCount >= (review.minimumCount ?? 0));
  const stored = meal.citrusChoices?.find(choice => choice.fruit === fruit);
  const parts = [...new Set(review.lines.flatMap(line => {
    const preparation = citrusPreparation(line.name);
    return preparation ? [preparation.part] : [];
  }))];
  const buyLabel = parts.length ? `Buy ${fruit} ${parts.join(" and ")} instead` : "Buy the prepared ingredient";
  const immutable = meal.locked || meal.status === "cooked";

  function commit(count: number | null | "remove") {
    if (!save(count === "remove" && stored ? stored : review, count)) setError("The dinner or pantry changed. Review the current amounts and try again.");
  }
  return <>
    <RequirementLines review={review} />
    <p>{availableCount ? `${fruitCount(fruit, availableCount)} available for this dinner.`
      : hasUncounted ? `Your pantry contains ${fruit}s.`
      : review.stockMeasureToReview ? `Your ${fruit}s are saved as ${review.stockMeasureToReview}. Enter a fruit count in Pantry to use them for this dinner.`
      : `No eligible ${fruit}s available for this dinner.`}
      {hasUncounted && (availableCount ? " Another batch has an unknown count." : " The pantry count is unknown.")}</p>
    {review.minimumCount !== undefined && <small>This recipe calls for at least {fruitCount(fruit, review.minimumCount)}.</small>}
    {immutable ? <p role="status">{meal.locked ? "Unlock this dinner in Plan to change its preparation." : "This dinner has been cooked."}</p> : <>
      {canConfirm && <form className="citrus-count-form dinner-amount-editor" onSubmit={event => {
        event.preventDefault();
        const parsed = parseMeasure(value);
        if (!parsed || parsed.dimension !== "count" || parsed.quantity <= 0) {
          setError("Enter a positive count, such as 1 or ½.");
          input.current?.focus();
          return;
        }
        if (review.minimumCount !== undefined && parsed.quantity < review.minimumCount) {
          setError(`Use at least ${fruitCount(fruit, review.minimumCount)} for the recipe’s stated amount.`);
          input.current?.focus();
          return;
        }
        if (!hasUncounted && parsed.quantity > availableCount) {
          setError(`Choose up to ${fruitCount(fruit, availableCount)}.`);
          input.current?.focus();
          return;
        }
        commit(parsed.quantity);
      }}>
        <label>How many {fruit}s will you use?<input ref={input} value={value} aria-describedby={error ? "citrus-choice-error" : undefined} onChange={event => { setValue(event.target.value); setError(""); }}
          autoComplete="off" placeholder="e.g. 1 or ½" required /></label>
        {review.lines.length > 1 && <small>Count each {fruit} once, including when you use both its juice and zest.</small>}
        <button type="submit" className="primary-button">Confirm fruit count</button>
      </form>}
      <div className="dinner-actions">
        {review.status !== "buy" && <button type="button" className="secondary-button" onClick={() => commit(null)}>{buyLabel}</button>}
        {stored && <button type="button" className="text-button" onClick={() => commit("remove")}>Remove choice</button>}
      </div>
    </>}
    {error && <p id="citrus-choice-error" role="alert" className="field-error">{error}</p>}
  </>;
}

export function CitrusPreparationReview({ meal, fruit, review, save, close, returnFocus }: {
  meal?: PlannedMeal; fruit: CitrusFruit; review?: CitrusReview; save: SaveCitrusChoice; close: () => void; returnFocus?: RefObject<HTMLElement | null>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const title = `Use your ${fruit}s`;
  const [saved, setSaved] = useState(false);
  // Let recalculation commit before the parent chooses a surviving focus target.
  useEffect(() => { if (saved) close(); }, [saved, close]);
  return <Modal className="kitchen-modal-backdrop shopping-review-backdrop" label={title} initialFocus={heading} close={close} returnFocus={returnFocus}>
    <section className="panel kitchen-modal shopping-ingredient-review">
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      {meal && <p className="review-dinner-context">{meal.title} · <time dateTime={meal.date}>{new Date(`${meal.date}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" })}</time></p>}
      {meal && review ? <CitrusForm key={`${meal.id}/${review.basis}`} meal={meal} review={review} save={(current, count) => {
        const accepted = save(current, count);
        if (accepted) setSaved(true);
        return accepted;
      }} />
        : <p role="status">This preparation is no longer needed. Check the current dinner for its latest amounts.</p>}
      <button type="button" className="text-button" onClick={close}>Close</button>
    </section>
  </Modal>;
}
