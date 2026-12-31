"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { dateLabel } from "../lib/date-label";
import type { DinnerAmountsPatch, KitchenCommandSender } from "../lib/kitchen-commands";
import type { KitchenState, PlannedMeal, ShoppingPurchase } from "../lib/kitchen-types";
import { dinnerChickpeaReviews, parseMeasure, type ShoppingIngredientSource, type ShoppingItem } from "../lib/quantities";
import { checkBeforeBuying, citrusChecks, type ShoppingDinner } from "../lib/shopping-export";
import { canUndoShoppingCheck } from "../lib/shopping-purchases";
import { ChickpeaFormReview, UnidentifiedChickpeas, type IdentifyChickpeaBatch } from "./ChickpeaFormReview";
import { CitrusPreparationReview } from "./CitrusPreparationReview";
import { DinnerAmounts } from "./DinnerAmounts";
import { Modal } from "./Modal";
import { ShoppingExport } from "./ShoppingExport";

interface DinnerShoppingContext extends ShoppingDinner {
  scope: "dinner" | "week";
  setScope: (scope: "dinner" | "week") => void;
  backToDinner: () => void;
  backToReceipt?: () => void;
}

function PurchaseConfirmation({ purchase }: { purchase: ShoppingPurchase }) {
  const notice = useRef<HTMLParagraphElement>(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => { (summary.current ?? notice.current)?.focus(); }, [purchase.id]);

  if (purchase.items.length === 1) {
    const { name, measure } = purchase.items[0].pantry;
    const parsed = parseMeasure(measure);
    const message = parsed && parsed.dimension !== "count"
      ? `Added ${measure} of ${name} to Pantry.`
      : `Added ${name} to Pantry (${measure || "amount unknown"}).`;
    return <div className="purchase-result"><p role="status" ref={notice} tabIndex={-1}>{message}</p></div>;
  }
  return <div className="purchase-result"><details>
    <summary ref={summary}><span role="status">Added {purchase.items.length} items to Pantry</span></summary>
    <ul>{purchase.items.map(({ pantry }) => <li key={pantry.id}>{pantry.name} ({pantry.measure || "amount unknown"})</li>)}</ul>
  </details></div>;
}

export type ShoppingReview = {
  source: ShoppingIngredientSource;
  name: string;
  dinnerTitle: string;
  rowKey: string;
  rowIndex: number;
};

export function DurableShoppingView({ items, today, checked, cycles, purchases, pendingPurchases, command, hasPlan, goPlan, meals, review, setReview, week, purchaseAction, confirmedPurchase, purchaseHistory, dinnerContext, dinnerHeadingRef, identifyBatch }: {
  items: ShoppingItem[]; today: string; checked: Record<string, boolean>; cycles?: KitchenState["shoppingCycles"]; purchases?: KitchenState["shoppingPurchases"];
  pendingPurchases?: ReadonlySet<string>;
  command: KitchenCommandSender; hasPlan: boolean; goPlan: () => void; week: string; purchaseAction?: ReactNode; purchaseHistory?: ReactNode;
  meals: KitchenState["meals"]; review: ShoppingReview | null; setReview: (review: ShoppingReview | null) => void;
  confirmedPurchase?: ShoppingPurchase;
  dinnerContext?: DinnerShoppingContext;
  dinnerHeadingRef: RefObject<HTMLHeadingElement | null>;
  identifyBatch: IdentifyChickpeaBatch;
}) {
  const focusedDinner = dinnerContext?.scope === "dinner" ? dinnerContext : undefined;
  const isBought = (item: ShoppingItem) => Boolean(checked[item.key]) && !item.sources.some(source => source.chickpeaReview?.form === null);
  const toBuy = items.filter((item) => !isBought(item)).sort((a, b) => Number(b.needsReview) - Number(a.needsReview));
  const bought = items.filter(isBought);
  const toCheck = toBuy.filter(checkBeforeBuying);
  const readyToBuy = toBuy.filter(item => !checkBeforeBuying(item));
  const visibleUnchecked = [...toCheck, ...readyToBuy];
  const remainingReviewCount = toBuy.filter(item => item.needsReview).length;
  const checkboxes = useRef(new Map<string, HTMLInputElement>());
  const rowElements = useRef(new Map<string, HTMLDivElement>());
  const listHeading = useRef<HTMLHeadingElement>(null);
  const reviewReturnFocus = useRef<HTMLElement | null>(null);
  const pointerLabel = useRef<HTMLLabelElement | null>(null);
  const boughtSummary = useRef<HTMLElement>(null);
  const [lastCheck, setLastCheck] = useState<{ key: string; cycleId: string; index: number } | null>(null);
  const undoItem = lastCheck && canUndoShoppingCheck(
    { shoppingChecked: checked, shoppingCycles: cycles, shoppingPurchases: purchases }, lastCheck.key, lastCheck.cycleId)
    ? bought.find(item => item.key === lastCheck.key) : undefined;
  const checklistContext = `${week}/${dinnerContext?.date ?? ""}/${dinnerContext?.scope ?? "week"}`;
  const pendingCheckFocus = useRef<{ context: string; key: string; bought: boolean; index?: number } | null>(null);

  // Quantity edits can change the shopping key, split this row, or cover it entirely.
  // Follow the original dinner lines through those recalculations.
  const relatedRows = review ? items.filter(item => item.sources.some(source => source.mealId === review.source.mealId
    && source.date === review.source.date && source.ingredientIndexes.some(index => review.source.ingredientIndexes.includes(index)))) : [];
  function openReview(item: ShoppingItem, source: ShoppingIngredientSource) {
    reviewReturnFocus.current = null;
    setReview({ source, name: item.name, dinnerTitle: meals[source.date]?.title ?? "", rowKey: item.key,
      rowIndex: [...visibleUnchecked, ...bought].findIndex(row => row.key === item.key) });
  }
  function closeReview() {
    if (!review) return;
    const visibleRows = boughtSummary.current?.closest("details")?.open ? [...visibleUnchecked, ...bought] : visibleUnchecked;
    const originalRow = visibleRows.some(item => item.key === review.rowKey && (relatedRows.includes(item) || !review.source.ingredientIndexes.length))
      ? rowElements.current.get(review.rowKey) : null;
    const originalButton = Array.from(originalRow?.querySelectorAll<HTMLButtonElement>("[data-review-meal]") ?? [])
      .find(button => button.dataset.reviewMeal === review.source.mealId && button.getClientRects().length);
    const row = visibleRows.find(item => relatedRows.includes(item)) ?? visibleRows[Math.min(review.rowIndex, visibleRows.length - 1)];
    const target = row && (checkboxes.current.get(row.key) ?? rowElements.current.get(row.key)?.querySelector<HTMLButtonElement>("[data-review-meal]"));
    reviewReturnFocus.current = originalButton ?? target ?? listHeading.current;
    setReview(null);
  }

  useLayoutEffect(() => {
    const pending = pendingCheckFocus.current;
    pendingCheckFocus.current = null;
    if (!pending || pending.context !== checklistContext || !checkboxes.current.has(pending.key)
      || Boolean(checked[pending.key]) !== pending.bought || document.activeElement !== document.body) return;
    const remaining = pending.bought ? visibleUnchecked.filter(item => checkboxes.current.has(item.key)) : bought;
    const neighbor = pending.index === undefined ? undefined : remaining[Math.min(pending.index, remaining.length - 1)];
    const target = neighbor ? checkboxes.current.get(neighbor.key)
      : pending.bought ? boughtSummary.current : checkboxes.current.get(pending.key);
    target?.focus();
  });

  function setItemBought(item: ShoppingItem, nextBought: boolean, keyboard: boolean) {
    const cycleId = nextBought ? crypto.randomUUID() : undefined;
    if (!command({ type: "SetShoppingBought", key: item.key, bought: nextBought }, cycleId)) return;
    const group = nextBought ? visibleUnchecked.filter(row => checkboxes.current.has(row.key)) : bought;
    const index = group.findIndex(row => row.key === item.key);
    setLastCheck(cycleId ? { key: item.key, cycleId, index } : null);
    if (keyboard) {
      pendingCheckFocus.current = { context: checklistContext, key: item.key, bought: nextBought, index };
    }
  }
  function undoCheck(keyboard: boolean) {
    if (!lastCheck || !undoItem || !command({ type: "UndoShoppingCheck", key: lastCheck.key, cycleId: lastCheck.cycleId })) return;
    setLastCheck(null);
    if (keyboard) pendingCheckFocus.current = { context: checklistContext, key: lastCheck.key, bought: false };
  }
  const renderItem = (item: ShoppingItem) => {
    const purchase = purchases?.find((purchase) => purchase.items.some((entry) => entry.key === item.key && entry.cycleId === cycles?.[item.key]));
    const pending = purchase && pendingPurchases?.has(purchase.id);
    const batch = purchase?.items.find((entry) => entry.key === item.key && entry.cycleId === cycles?.[item.key]);
    const beginPurchase = (bought: boolean) => {
      if (!purchase || !batch) return;
      const previous = { purchaseId: purchase.id, key: batch.key, cycleId: batch.cycleId, pantryId: batch.pantry.id };
      command({ type: "BeginPurchaseCycle", previous, bought });
    };
    const checks = citrusChecks(item);
    const chickpeaChecks = item.sources.filter(source => source.chickpeaReview?.form === null);
    const bareBatches = [...new Map(item.sources.flatMap(source => source.chickpeaReview?.form
      ? source.chickpeaReview.bareBatches.map(batch => [batch.id, batch] as const) : [])).values()];
    const amountReviews = item.needsReview ? item.sources.filter(source => source.citrusReview?.status !== "check" && source.chickpeaReview?.form !== null
      && (!checks.length || source.reviewWarnings.length || !parseMeasure(item.requiredMeasure))) : [];
    const showBought = !chickpeaChecks.length && (!checks.length || isBought(item));
    return <div ref={element => { if (element) rowElements.current.set(item.key, element); else rowElements.current.delete(item.key); }} className={`shopping-item ${isBought(item) ? "checked" : ""}`} key={item.key}>
        {showBought ? <label onClickCapture={event => {
          const label = event.currentTarget;
          if (event.target === label.control || event.detail === 0) return;
          // WebKit forwards a pointer click on the label as a zero-detail checkbox click.
          pointerLabel.current = label;
          window.setTimeout(() => { if (pointerLabel.current === label) pointerLabel.current = null; }, 0);
        }}><input type="checkbox" aria-label={`Bought ${item.name} ${item.measure}`} checked={Boolean(checked[item.key])}
          ref={input => { if (input) checkboxes.current.set(item.key, input); else checkboxes.current.delete(item.key); }}
          onChange={event => {
            const keyboard = "detail" in event.nativeEvent && event.nativeEvent.detail === 0
              && pointerLabel.current?.control !== event.currentTarget;
            pointerLabel.current = null;
            setItemBought(item, event.currentTarget.checked, keyboard);
          }} /><span><strong>{item.name}</strong><small>{item.measure}</small></span></label> : <p className="citrus-pending-amount"><strong>{item.name}</strong> · {item.measure}</p>}
        <div className="shopping-detail">
          {focusedDinner && item.mealDates.length > 1 && <small>Shared weekly total for {item.mealDates.map(date => dateLabel(date)).join(" and ")}.</small>}
          {item.preparationNote && !checks.length && !chickpeaChecks.length && !bareBatches.length && <small>{item.preparationNote}</small>}
          {chickpeaChecks.map(source => <button className="text-button" key={`${source.mealId}/${source.chickpeaReview!.ingredientIndex}`}
            data-review-meal={source.mealId} onClick={() => openReview(item, source)}>Choose chickpea form for {dateLabel(source.date)}</button>)}
          <UnidentifiedChickpeas batches={bareBatches} form={item.sources.find(source => source.chickpeaReview?.bareBatches.length)?.chickpeaReview?.form}
            identify={identifyBatch} fallbackFocus={() => checkboxes.current.get(item.key) ?? listHeading.current} />
          {checks.length > 0 && <><b>Check your {checks[0].citrusReview!.fruit}s</b><div>{checks.map(source =>
            <button className="text-button" key={source.mealId} data-review-meal={source.mealId}
              aria-label={`Use your ${source.citrusReview!.fruit}s for ${dateLabel(source.date)}`} onClick={() => openReview(item, source)}>
              Use your {source.citrusReview!.fruit}s for {dateLabel(source.date)}
            </button>)}</div></>}
          {amountReviews.length > 0 && <><b>{item.preparationNote && !checks.length ? "Review preparation" : "Review amount"}</b><div>{amountReviews.map(source =>
            <button className="text-button" key={source.date} data-review-meal={source.mealId} aria-label={`Review ${item.name} for ${dateLabel(source.date)}`}
              onClick={() => openReview(item, source)}>Review {dateLabel(source.date)}</button>)}</div></>}
          <details className="calculation-details"><summary>See calculation</summary><small>Plan: {item.requiredMeasure}{item.pantryMeasure ? `. Pantry: ${item.pantryMeasure}` : ""}</small>{item.notes.map((note, index) => <small key={index}>{note}</small>)}<small>For: {item.recipeTitles.join(", ")}</small></details>
          {isBought(item) && pending && <small>Purchase pending. Wait for confirmation before buying again.</small>}
          {isBought(item) && batch && !pending && <>
            <small>Already added to pantry. Another purchase creates a separate batch after review.</small>
            <div className="shopping-repeat-actions">
              <button className="text-button" aria-label={`Need to buy again ${item.name}`} onClick={() => beginPurchase(false)}>Need to buy again</button>
              <button className="text-button" aria-label={`Record another purchase ${item.name}`} onClick={() => beginPurchase(true)}>Record another purchase</button>
            </div>
          </>}
          {isBought(item) && purchases && !batch && <small>Not yet added to pantry. Review this purchase with “Add bought items to pantry”.</small>}
        </div>
      </div>;
  };
  const uncheckedRows = readyToBuy.map(renderItem);
  const undoRow = undoItem && <div key="last-check" className="shopping-check-result">
    <span title={undoItem.name}>Checked {undoItem.name}</span>
    <button className="text-button" aria-label={`Undo checking ${undoItem.name}`} onClick={event => undoCheck(event.detail === 0)}>Undo</button>
  </div>;
  if (lastCheck && undoRow && uncheckedRows.length) uncheckedRows.splice(lastCheck.index, 0, undoRow);
  return <div className="shopping-layout focused-shopping">
    <section className="panel shopping-panel">
      {dinnerContext && <section className="shopping-dinner-context" aria-label="Dinner shopping context">
        <div className="shopping-dinner-heading">
          <h2 ref={dinnerHeadingRef} tabIndex={-1}>{dinnerContext.title}</h2>
          <time dateTime={dinnerContext.date}>{dateLabel(dinnerContext.date)}</time>
          {dinnerContext.backToReceipt
            ? <button className="text-button" onClick={dinnerContext.backToReceipt}>Back to receipt</button>
            : <button className="text-button" onClick={dinnerContext.backToDinner}>Back to dinner</button>}
        </div>
        <div className="shopping-scope" role="group" aria-label="Shopping list scope">
          <button className="secondary-button" aria-pressed={dinnerContext.scope === "dinner"} onClick={() => dinnerContext.setScope("dinner")}>For this dinner</button>
          <button className="secondary-button" aria-pressed={dinnerContext.scope === "week"} onClick={() => dinnerContext.setScope("week")}>Whole week</button>
        </div>
        {focusedDinner && items.length > 0 && <p className="quantity-note">Amounts are weekly totals. Checking an item marks it bought for the whole week.</p>}
      </section>}
      <div className="section-heading">
        <div><p>Week of {dateLabel(week)}</p>
          <div className="shopping-counts" role="status">
            <h2 ref={listHeading} tabIndex={-1}>{toBuy.length} {toBuy.length === 1 ? "item" : "items"} left</h2>
            {remainingReviewCount > 0 && <small>{remainingReviewCount} to review</small>}
          </div>
        </div>
        <button className="text-button" onClick={goPlan}>Edit plan</button>
      </div>
      {confirmedPurchase && <PurchaseConfirmation key={confirmedPurchase.id} purchase={confirmedPurchase} />}
      {items.length ? <>
        {toCheck.length > 0 && <section className="shopping-list" aria-label="Check before buying"><h3>Check before buying</h3>{toCheck.map(renderItem)}</section>}
        {toCheck.length > 0 && !readyToBuy.length && undoRow}
        {readyToBuy.length ? <section className="shopping-list" aria-label="To buy">{uncheckedRows}</section> : !toCheck.length && <>
          {undoRow}
          <p role="status">{focusedDinner ? "Everything for this dinner is checked." : "Everything on this list is checked."}</p>
        </>}
        {purchaseAction && <div className="purchase-action">{purchaseAction}</div>}
        {bought.length > 0 && <details className="bought-items"><summary ref={boughtSummary}>Bought ({bought.length})</summary><section className="shopping-list" aria-label="Bought items">{bought.map(renderItem)}</section>{!focusedDinner && <button className="text-button" onClick={() => command({ type: "UncheckShoppingWeek", week })}>Uncheck all</button>}</details>}
        <details className="shopping-help"><summary>How totals work</summary><p>Unfinished dinners in this week are added together, then compatible pantry amounts are subtracted. Cooked and uncooked ingredients stay separate. Unclear amounts and preparation differences need review. Changed quantities become unchecked. Checking an item does not change your pantry. For an item already added to pantry, choose “Need to buy again” to return it to the list, or “Record another purchase” to review another separate batch.</p></details>
      </> : focusedDinner ? <p className="empty-state" role="status">No weekly shopping items for this dinner.</p> : <div className="empty-state"><strong>{hasPlan ? "No remaining shopping for these dinners." : "Plan a few dinners first."}</strong><p>{hasPlan ? "Known quantities are covered or the meals have been cooked." : "Choose dinners to build your shopping totals."}</p><button className="primary-button" onClick={goPlan}>Go to weekly plan</button></div>}
      {!focusedDinner && purchaseHistory}
      <ShoppingExport items={toBuy} week={week} dinner={focusedDinner} />
    </section>
    {review?.source.chickpeaReview?.form === null ? <ChickpeaFormReview
      meal={meals[review.source.date]?.id === review.source.mealId ? meals[review.source.date] : undefined}
      snapshot={review.source.chickpeaReview}
      current={meals[review.source.date]?.id === review.source.mealId
        ? dinnerChickpeaReviews(meals[review.source.date]).find(line => line.ingredientIndex === review.source.chickpeaReview?.ingredientIndex) : undefined}
      close={closeReview} returnFocus={reviewReturnFocus}
      save={(snapshot, form, useSavedAmount) => command({ type: "SetDinnerChickpeaChoice", date: review.source.date, expectedMealId: review.source.mealId,
        ingredientIndex: snapshot.ingredientIndex, expectedBasis: snapshot.basis, form, useSavedAmount })} />
      : review?.source.citrusReview?.status === "check" ? <CitrusPreparationReview
      fruit={review.source.citrusReview.fruit}
      meal={meals[review.source.date]?.id === review.source.mealId ? meals[review.source.date] : undefined}
      review={relatedRows.flatMap(row => row.sources).find(source => source.mealId === review.source.mealId && source.citrusReview?.fruit === review.source.citrusReview?.fruit)?.citrusReview}
      close={closeReview} returnFocus={reviewReturnFocus}
      save={(current, count) => command({ type: "SetDinnerCitrusChoice", date: review.source.date, expectedMealId: review.source.mealId,
        fruit: current.fruit, basis: current.basis, count, today })} />
      : review && <ShoppingIngredientReview review={review} meal={meals[review.source.date]} rows={relatedRows}
      close={closeReview} returnFocus={reviewReturnFocus}
      patch={patch => command({ type: "ChangeDinnerAmounts", date: review.source.date, expectedMealId: review.source.mealId, patch })} />}
  </div>;
}

function ShoppingIngredientReview({ review, meal, rows, patch, close, returnFocus }: {
  review: ShoppingReview; meal?: PlannedMeal; rows: ShoppingItem[];
  patch: (patch: DinnerAmountsPatch) => void; close: () => void; returnFocus: RefObject<HTMLElement | null>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { source } = review;
  const title = `Review ${review.name}`;
  const available = meal?.id === source.mealId && meal.recipe && source.ingredientIndexes.length > 0
    && source.ingredientIndexes.every(index => meal.recipe?.ingredients?.[index]);
  const warnings = [...new Set(rows.flatMap(row => row.sources.find(item => item.mealId === source.mealId && item.date === source.date)?.reviewWarnings ?? []))];
  return <Modal className="kitchen-modal-backdrop shopping-review-backdrop" label={title} initialFocus={heading} returnFocus={returnFocus} close={close}>
    <section className="panel kitchen-modal shopping-ingredient-review" onKeyDownCapture={event => {
      // Invalid drafts use the field's existing Escape-to-restore behavior.
      if (event.key === "Escape" && event.target instanceof HTMLInputElement && event.target.getAttribute("aria-invalid") !== "true") {
        event.preventDefault();
        close();
      }
    }}>
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      <p className="review-dinner-context">{review.dinnerTitle} · <time dateTime={source.date}>{dateLabel(source.date)}</time></p>
      {available ? <>
        {warnings.map(warning => <p className="review-warning" key={warning}>{warning}</p>)}
        <DinnerAmounts meal={meal} patch={patch} focusIndexes={source.ingredientIndexes} />
      </> : <p role="status">{meal && meal.id !== source.mealId ? "The dinner on this date was replaced." : "The original dinner ingredients are no longer available."}</p>}
      <button className="primary-button" onClick={close}>Back to shopping</button>
    </section>
  </Modal>;
}
