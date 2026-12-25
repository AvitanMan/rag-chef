"use client";

/* eslint-disable @next/next/no-img-element -- Source recipe images are dynamic. */

import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction, type ReactNode, type RefObject } from "react";
import { ValidatedInput } from "./ValidatedInput";
import { measureInputProblem } from "../lib/kitchen-validation";
import { Modal } from "./Modal";
import type { KitchenState, PlannedMeal } from "../lib/kitchen-types";
import { DINNER_AMOUNT_LIMITS, mealScale } from "../lib/kitchen-types";
import type { Recipe } from "../lib/recipe-types";
import { addDateDays, weekStart } from "../lib/kitchen-state";
import { mealAmountLabel, formatMeasure, plannedIngredientMeasure, type ShoppingItem } from "../lib/quantities";
import { canUndoShoppingCheck, type DinnerAmountsPatch, type KitchenCommandSender } from "../lib/kitchen-commands";
import { ShoppingExport } from "./ShoppingExport";
import type { ShoppingDinner } from "../lib/shopping-export";

export function dateLabel(date: string, options: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en", options);
}

export function DurablePlanView({ week, today, setWeek, meals, command, removeMeals, chooseMeal, chooseDay, cookMeal, reviewDate, setReviewDate, generatePlan, fillReady, preferReviewedMains, setPreferReviewedMains, openMeal, markCooked, undoCooked, goShopping, catalogState, retryCatalog, planningNotice, planningReasons = {}, focusDate, clearFocusDate, shoppingCount = 0 }: {
  shoppingCount?: number;
  today?: string;
  focusDate?: string | null;
  clearFocusDate?: () => void;
  catalogState: "loading" | "ready" | "error";
  retryCatalog: () => void;
  planningNotice: string;
  planningReasons?: Record<string, string>;
  week: string;
  setWeek: (week: string) => void;
  meals: Record<string, PlannedMeal>;
  command: KitchenCommandSender;
  removeMeals: (dates: string[]) => void;
  chooseMeal: (date: string, recipe: Recipe, template?: PlannedMeal, expectedId?: string | null) => boolean;
  chooseDay: (date: string) => void;
  cookMeal: (date: string) => void;
  reviewDate: string | null;
  setReviewDate: Dispatch<SetStateAction<string | null>>;
  generatePlan: () => void;
  fillReady: boolean;
  preferReviewedMains: boolean;
  setPreferReviewedMains: (value: boolean) => void;
  openMeal: (date: string) => void;
  markCooked: (date: string) => void;
  undoCooked: (date: string) => void;
  goShopping: () => void;
}) {
  const [pending, setPending] = useState<{ date: string; recipe: Recipe; template?: PlannedMeal; expectedId: string } | null>(null);
  const [clearConfirm, setClearConfirm] = useState(false);
  useEffect(() => {
    if (!reviewDate) return;
    const frame = requestAnimationFrame(() => document.getElementById(`amounts-${reviewDate}`)?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [reviewDate]);
  useEffect(() => {
    if (!focusDate) return;
    const frame = requestAnimationFrame(() => {
      const card = document.getElementById(`dinner-${focusDate}`);
      card?.scrollIntoView({ block: "center", behavior: "instant" });
      card?.focus({ preventScroll: true });
      clearFocusDate?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusDate, clearFocusDate]);
  const dates = Array.from({ length: 7 }, (_, index) => addDateDays(week, index));
  const requestChoice = (date: string, recipe: Recipe, template?: PlannedMeal) => {
    if (meals[date]?.locked || meals[date]?.status === "cooked") return;
    if (meals[date]) setPending({ date, recipe, template, expectedId: meals[date].id });
    else chooseMeal(date, recipe, template, null);
  };
  const patchMeal = (date: string, expectedMealId: string, patch: DinnerAmountsPatch) => command({ type: "ChangeDinnerAmounts", date, expectedMealId, patch, today });
  const count = dates.filter((date) => meals[date]).length;
  const needsReview = dates.filter((date) => {
    const meal = meals[date];
    return meal && meal.status !== "cooked" && (!meal.recipe || (meal.planningIngredients ?? meal.recipe.ingredients).some((item, index) => !plannedIngredientMeasure(meal, index, item)));
  });

  return (
    <>
      {today && weekStart(today) === week && <section className="panel today-summary" aria-label="Today’s dinner">
        <div><span className="eyebrow">Today · {dateLabel(today)}</span><strong>{meals[today]?.title ?? "What’s for dinner tonight?"}</strong>
          {meals[today] && <small>{meals[today].status === "cooked" ? "Cooked" : meals[today].servings ? `${meals[today].servings} servings` : `${mealScale(meals[today])} recipe batches`}{meals[today].locked ? " · Locked" : ""}</small>}
        </div>
        <div className="today-actions">{!meals[today] ? <button className="primary-button" onClick={() => chooseDay(today)}>Choose tonight’s dinner</button> : <>
          {meals[today].recipe && meals[today].status !== "cooked" && <button className="primary-button" onClick={() => cookMeal(today)}>Cook this dinner</button>}
          {!meals[today].locked && meals[today].status !== "cooked" && <button className="text-button" onClick={() => chooseDay(today)}>Change</button>}
          {meals[today].status === "cooked" && meals[today].recipe && <button className="text-button" onClick={() => openMeal(today)}>View cooked dinner</button>}
        </>}
          <button className="text-button" aria-label="Review shopping" onClick={goShopping}>Review shopping{shoppingCount ? ` · ${shoppingCount} to buy` : ""}</button>
        </div>
      </section>}
      <section className="week-navigation" aria-label="Plan week">
        <div className="week-range">
          <button className="secondary-button" aria-label="Previous week" onClick={() => setWeek(addDateDays(week, -7))}>←</button>
          <strong>{dateLabel(week, { month: "long", day: "numeric", year: "numeric" })} – {dateLabel(dates[6], { month: "short", day: "numeric" })}</strong>
          <button className="secondary-button" aria-label="Next week" onClick={() => setWeek(addDateDays(week, 7))}>→</button>
        </div>
        <div className="week-status">
          <span>{count} of 7 dinners planned.</span>
          <button className="secondary-button" disabled={!today || week === weekStart(today)} onClick={() => { if (today) setWeek(weekStart(today)); }}>This week</button>
        </div>
      </section>
      <section className="planner-intro" aria-label="Plan actions">
        <div className="planner-actions"><button className="secondary-button" onClick={generatePlan} disabled={!fillReady || count === 7 || catalogState !== "ready"}>Fill empty days</button><details><summary>More</summary><button className="text-button" onClick={() => setClearConfirm(true)}>Clear unlocked</button></details></div>
        <details className="fill-options"><summary>Fill options</summary><label className="planner-preference"><input type="checkbox" checked={preferReviewedMains} onChange={(event) => setPreferReviewedMains(event.target.checked)} />Prefer reviewed mains</label>
        <p className="quantity-note">{preferReviewedMains ? "Reviewed mains come first. If they run out, unreviewed recipes can fill the remaining days; known sides and desserts stay out." : "Use the wider collection, including sides and desserts. Check that each choice makes a complete dinner."}</p></details>
      </section>
      {catalogState !== "ready" && <div className="inline-confirm" role="status"><span>{catalogState === "loading" ? "Loading the full recipe catalog…" : "The full recipe catalog could not load. Your saved dinners are unchanged."}</span>{catalogState === "error" && <button className="secondary-button" onClick={retryCatalog}>Retry catalog</button>}</div>}
      {planningNotice && <p role="status">{planningNotice}</p>}
      {needsReview.length > 0 && <div className="inline-confirm"><span>{needsReview.length} {needsReview.length === 1 ? "dinner needs" : "dinners need"} amount review. Shopping is still available.</span><button className="text-button" onClick={() => { setReviewDate(needsReview[0]); document.getElementById(`amounts-${needsReview[0]}`)?.scrollIntoView({ block: "center" }); }}>Review amounts</button></div>}
      {clearConfirm && <div className="inline-confirm" role="alert"><span>Remove this week’s unlocked, uncooked dinners? Locked and cooked meals will stay.</span><button className="secondary-button" onClick={() => setClearConfirm(false)}>Keep meals</button><button className="primary-button" onClick={() => {
        removeMeals(dates);
        setClearConfirm(false);
      }}>Remove unlocked meals</button></div>}
      <section className="week-grid durable-week">
        {dates.map((date) => {
          const meal = meals[date];
          const recipe = meal?.recipe;
          const immutable = meal?.locked || meal?.status === "cooked";
          return <article className={`day-card ${meal ? "filled" : ""} ${date === today ? "is-today" : ""}`} key={date} id={`dinner-${date}`} tabIndex={-1} aria-label={dateLabel(date)} aria-current={date === today ? "date" : undefined}>
            <div className="day-heading"><span className="day-name">{dateLabel(date)}</span>{date === today && <span className="today-badge">Today</span>}{meal && <span className={`meal-status ${meal.status}`}>{meal.status === "cooked" ? "Cooked" : meal.locked ? "Locked" : "Planned"}</span>}</div>
            {recipe ? <>{recipe.image && <button className="day-image" onClick={() => openMeal(date)} aria-label={`View photo of ${meal.title}`}><img src={recipe.image} alt="" /></button>}<button className="day-recipe-title" onClick={() => openMeal(date)} aria-label={`Open ${meal.title} on ${dateLabel(date)}`}>{meal.title}</button></> : meal ? <div className="missing-recipe"><strong>{meal.title}</strong><p>Recipe unavailable. Choose a replacement to recover its shopping amounts.</p></div> : null}
            {!immutable && <button className={meal ? "text-button" : "primary-button"} onClick={() => chooseDay(date)} aria-label={`${meal ? "Change dinner" : "Choose dinner"} ${dateLabel(date)}`}>{meal ? "Change dinner" : "Choose dinner"}</button>}
            {meal && planningReasons[meal.id] && <p className="quantity-note">{planningReasons[meal.id]}</p>}
            {meal && <>
              <div className="meal-amounts">
                {meal.baseServings ? <label>Cook for<ValidatedInput type="number" {...DINNER_AMOUNT_LIMITS.servings} aria-label={`Servings ${dateLabel(date)}`} value={meal.servings ?? meal.baseServings} disabled={Boolean(immutable)} onCommit={(value) => patchMeal(date, meal.id, { servings: Number(value) })} /><span>servings</span></label> : <label>Recipe batches<ValidatedInput type="number" {...DINNER_AMOUNT_LIMITS.batches} aria-label={`Batches ${dateLabel(date)}`} value={meal.batches} disabled={Boolean(immutable)} onCommit={(value) => patchMeal(date, meal.id, { batches: Number(value) })} /></label>}
              </div>
              {recipe && meal.status === "planned" && <button className="primary-button" onClick={() => cookMeal(date)} aria-label={`Cook ${meal.title} ${dateLabel(date)}`}>Cook</button>}
              {recipe && <details id={`amounts-${date}`} className="meal-review" open={reviewDate === date} onToggle={(event) => { if (event.currentTarget.open) setReviewDate(date); else setReviewDate((current) => current === date ? null : current); }}><summary>Adjust amounts</summary>
                <DinnerAmounts meal={meal} patch={(patch) => patchMeal(date, meal.id, patch)} /></details>}
              {meal.status === "cooked" && <button className="text-button" onClick={() => undoCooked(date)}>Undo cooked</button>}
              <details className="meal-more"><summary>More options</summary><div className="meal-controls">
                {recipe && meal.status === "planned" && <button className="text-button" onClick={() => markCooked(date)}>Mark cooked without cooking mode</button>}
                {meal.status !== "cooked" && <><button className="text-button" onClick={() => command({ type: "SetDinnerLocked", date, expectedMealId: meal.id, locked: !meal.locked })}>{meal.locked ? "Unlock" : "Lock"}</button><button className="text-button" disabled={meal.locked} onClick={() => removeMeals([date])}>Remove</button></>}
              </div>
              {recipe && <label className="copy-meal">Copy dinner to<select aria-label={`Copy ${dateLabel(date)} dinner`} value="" onChange={(event) => { if (event.target.value) requestChoice(event.target.value, recipe, meal); }}><option value="">Choose day…</option>{dates.filter((target) => target !== date && !meals[target]?.locked && meals[target]?.status !== "cooked").map((target) => <option key={target} value={target}>{dateLabel(target)}{meals[target] ? " (replace)" : ""}</option>)}</select></label>}
              </details>
            </>}
          </article>;
        })}
      </section>
      {(!today || weekStart(today) !== week) && <div className="plan-footer"><button className="primary-button" onClick={goShopping}>Review shopping</button></div>}
      {pending && <Modal className="kitchen-modal-backdrop" label="Replace dinner" close={() => setPending(null)}><section className="panel kitchen-modal"><h2>Replace this dinner?</h2><p>{meals[pending.date]?.title} on {dateLabel(pending.date)} will be replaced with {pending.recipe.title}.</p>{(meals[pending.date]?.id !== pending.expectedId || meals[pending.date]?.locked || meals[pending.date]?.status === "cooked") && <p>This dinner changed or became protected. Cancel and choose again.</p>}<div className="modal-actions"><button className="secondary-button" onClick={() => setPending(null)}>Keep current dinner</button><button className="primary-button" disabled={meals[pending.date]?.id !== pending.expectedId || meals[pending.date]?.locked || meals[pending.date]?.status === "cooked"} onClick={() => { if (chooseMeal(pending.date, pending.recipe, pending.template, pending.expectedId)) setPending(null); }}>Replace dinner</button></div></section></Modal>}
    </>
  );
}

interface DinnerShoppingContext extends ShoppingDinner {
  scope: "dinner" | "week";
  setScope: (scope: "dinner" | "week") => void;
  backToDinner: () => void;
}

interface ShoppingProps {
  items: ShoppingItem[]; checked: Record<string, boolean>; cycles?: KitchenState["shoppingCycles"]; purchases?: KitchenState["shoppingPurchases"];
  command: KitchenCommandSender; hasPlan: boolean; goPlan: () => void; reviewMeal: (date: string) => void; week: string; purchaseAction?: ReactNode; purchaseHistory?: ReactNode;
  dinnerContext?: DinnerShoppingContext;
  dinnerHeadingRef: RefObject<HTMLHeadingElement | null>;
}

type LastCheck = { key: string; cycleId: string; index: number; scope: string };

/** Undo is local to this visit. The kitchen owns the check and verifies its purchase cycle again on replay. */
export function ShoppingWorkspace(props: ShoppingProps) {
  const { checked, cycles, purchases, items, dinnerContext, week } = props;
  const scope = [week, dinnerContext?.date, dinnerContext?.scope].join("/");
  const [lastCheck, setLastCheck] = useState<LastCheck | null>(null);
  const state = { shoppingChecked: checked, shoppingCycles: cycles, shoppingPurchases: purchases };
  if (lastCheck && (scope !== lastCheck.scope || !items.some(item => item.key === lastCheck.key)
    || !canUndoShoppingCheck(state, lastCheck.key, lastCheck.cycleId))) setLastCheck(null);
  const panel = useRef<HTMLElement>(null);
  const pointerLabel = useRef<HTMLLabelElement | null>(null);
  const focus = useRef<{ key: string; bought: boolean; index?: number } | null>(null);
  useLayoutEffect(() => {
    const pending = focus.current;
    focus.current = null;
    if (!pending || !panel.current || document.activeElement !== document.body || Boolean(checked[pending.key]) !== pending.bought) return;
    // Checking a box moves it to a different list. Continue in the original group if another item remains.
    const boxes = Array.from(panel.current.querySelectorAll<HTMLInputElement>("input[data-shopping-key]"));
    const remaining = boxes.filter(box => box.checked !== pending.bought);
    const neighbor = pending.index === undefined ? undefined : remaining[Math.min(pending.index, remaining.length - 1)];
    const target = neighbor ?? (pending.bought ? panel.current.querySelector<HTMLElement>(".bought-items > summary")
      : boxes.find(box => box.dataset.shoppingKey === pending.key));
    target?.focus();
  });
  return <DurableShoppingView {...props} checklist={{ panel, pointerLabel, lastCheck, changed(key, cycleId, bought, keyboard, index) {
    setLastCheck(bought && index !== undefined ? { key, cycleId, index, scope } : null);
    if (keyboard) focus.current = { key, bought, index };
  } }} />;
}

export function DurableShoppingView({ items, checked, cycles, purchases, command, hasPlan, goPlan, reviewMeal, week, purchaseAction, purchaseHistory, dinnerContext, dinnerHeadingRef, checklist }: ShoppingProps & {
  checklist?: {
    panel: RefObject<HTMLElement | null>;
    pointerLabel: RefObject<HTMLLabelElement | null>;
    lastCheck: LastCheck | null;
    changed: (key: string, cycleId: string, bought: boolean, keyboard: boolean, index?: number) => void;
  };
}) {
  const focusedDinner = dinnerContext?.scope === "dinner" ? dinnerContext : undefined;
  const toBuy = items.filter((item) => !checked[item.key]).sort((a, b) => Number(b.needsReview) - Number(a.needsReview));
  const bought = items.filter((item) => checked[item.key]);
  const reviewCount = items.filter((item) => item.needsReview).length;
  const renderItem = (item: ShoppingItem, index: number) => {
    const purchase = purchases?.find((purchase) => purchase.items.some((entry) => entry.key === item.key && entry.cycleId === cycles?.[item.key]));
    const batch = purchase?.items.find((entry) => entry.key === item.key && entry.cycleId === cycles?.[item.key]);
    const beginPurchase = (bought: boolean) => {
      if (!purchase || !batch) return;
      const previous = { purchaseId: purchase.id, key: batch.key, cycleId: batch.cycleId, pantryId: batch.pantry.id };
      command({ type: "BeginPurchaseCycle", previous, bought });
    };
    return <div className={`shopping-item ${checked[item.key] ? "checked" : ""}`} key={item.key}>
        <label onClickCapture={event => {
          const label = event.currentTarget;
          if (!checklist || event.target === label.control || event.detail === 0) return;
          // WebKit forwards label taps as checkbox clicks with the same detail as a keyboard click.
          const { pointerLabel } = checklist;
          pointerLabel.current = label;
          window.setTimeout(() => { if (pointerLabel.current === label) pointerLabel.current = null; }, 0);
        }}><input type="checkbox" data-shopping-key={item.key} aria-label={`Bought ${item.name} ${item.measure}`} checked={Boolean(checked[item.key])}
          onChange={event => {
            const next = event.target.checked;
            const cycleId = crypto.randomUUID();
            if (!command({ type: "SetShoppingBought", key: item.key, bought: next }, cycleId)) return;
            checklist?.changed(item.key, cycleId, next, "detail" in event.nativeEvent && event.nativeEvent.detail === 0
              && checklist.pointerLabel.current?.control !== event.currentTarget, index);
          }} /><span><strong>{item.name}</strong><small>{item.measure}</small></span></label>
        <div className="shopping-detail">
          {focusedDinner && item.mealDates.length > 1 && <small>Shared weekly total for {item.mealDates.map(date => dateLabel(date)).join(" · ")}.</small>}
          {item.preparationNote && <small>{item.preparationNote}</small>}
          {item.needsReview && <><b>{item.preparationNote ? "Review preparation" : "Review amount"}</b><div>{item.mealDates.map((date) => <button className="text-button" key={date} aria-label={`Review ${item.name} for ${dateLabel(date)}`} onClick={() => reviewMeal(date)}>Review {dateLabel(date)}</button>)}</div></>}
          <details className="calculation-details"><summary>See calculation</summary><small>Plan: {item.requiredMeasure}{item.pantryMeasure ? ` · Pantry: ${item.pantryMeasure}` : ""}</small>{item.notes.map((note, index) => <small key={index}>{note}</small>)}<small>For: {item.recipeTitles.join(", ")}</small></details>
          {checked[item.key] && batch && <>
            <small>Already added to pantry. Another purchase creates a separate batch after review.</small>
            <div className="shopping-repeat-actions">
              <button className="text-button" aria-label={`Need to buy again ${item.name}`} onClick={() => beginPurchase(false)}>Need to buy again</button>
              <button className="text-button" aria-label={`Record another purchase ${item.name}`} onClick={() => beginPurchase(true)}>Record another purchase</button>
            </div>
          </>}
          {checked[item.key] && purchases && !batch && <small>Not yet added to pantry. Review this purchase with “Add bought items to pantry”.</small>}
        </div>
      </div>;
  };
  const lastCheck = checklist?.lastCheck;
  const recent = lastCheck && bought.find(item => item.key === lastCheck.key);
  const rows = toBuy.map(renderItem);
  if (recent && lastCheck) rows.splice(lastCheck.index, 0, <div className="shopping-check-result" key="last-check">
    <span role="status">Checked {recent.name} · {recent.measure}</span>
    <button className="text-button" aria-label={`Undo checking ${recent.name}`} onClick={event => {
      if (command({ type: "UndoShoppingCheck", key: recent.key, cycleId: lastCheck.cycleId }))
        checklist.changed(recent.key, lastCheck.cycleId, false, event.detail === 0);
    }}>Undo</button>
  </div>);
  return <div className="shopping-layout focused-shopping">
    <section className="panel shopping-panel" ref={checklist?.panel}>
      {dinnerContext && <section className="shopping-dinner-context" aria-label="Dinner shopping context">
        <div><h2 ref={dinnerHeadingRef} tabIndex={-1}>{dinnerContext.title}</h2><p>{dateLabel(dinnerContext.date)}</p></div>
        <button className="text-button" onClick={dinnerContext.backToDinner}>Back to dinner</button>
        <div className="shopping-scope" role="group" aria-label="Shopping list scope">
          <button className="secondary-button" aria-pressed={dinnerContext.scope === "dinner"} onClick={() => dinnerContext.setScope("dinner")}>For this dinner</button>
          <button className="secondary-button" aria-pressed={dinnerContext.scope === "week"} onClick={() => dinnerContext.setScope("week")}>Whole week</button>
        </div>
        {focusedDinner && items.length > 0 && <p className="quantity-note">Amounts are weekly totals for items used by this dinner. Checking an item marks it bought for the whole week.</p>}
      </section>}
      <div className="section-heading"><div><p>Week of {dateLabel(week)}</p><h2 role="status">{toBuy.length} {toBuy.length === 1 ? "item" : "items"} left</h2></div><button className="text-button" onClick={goPlan}>Edit plan</button></div>
      {!focusedDinner && <ShoppingExport items={toBuy} week={week} />}
      {purchaseAction && <div className="purchase-action">{purchaseAction}<small>Review amounts before updating stock.</small></div>}
      {!focusedDinner && purchaseHistory}
      {reviewCount > 0 && <p className="quantity-note" role="status">{reviewCount} {reviewCount === 1 ? "item needs" : "items need"} review. You can still use this list.</p>}
      {items.length ? <>
        {toBuy.length ? <section className="shopping-list" aria-label="To buy">{rows}</section> : <>
          {rows}
          <p role="status">{focusedDinner ? "Everything for this dinner is checked." : "Everything on this list is checked."}</p>
        </>}
        {bought.length > 0 && <details className="bought-items"><summary>Bought ({bought.length})</summary><section className="shopping-list" aria-label="Bought items">{bought.map(renderItem)}</section>{!focusedDinner && <button className="text-button" onClick={() => command({ type: "UncheckShoppingWeek", week })}>Uncheck all</button>}</details>}
        <details className="shopping-help"><summary>How totals work</summary><p>Unfinished dinners in this week are added together, then compatible pantry amounts are subtracted. Cooked and uncooked ingredients stay separate. Unclear amounts and preparation differences need review. Changed quantities become unchecked. Checking an item does not change your pantry. For an item already added to pantry, choose “Need to buy again” to return it to the list, or “Record another purchase” to review another separate batch.</p></details>
      </> : focusedDinner ? <p className="empty-state" role="status">No weekly shopping items for this dinner.</p> : <div className="empty-state"><strong>{hasPlan ? "No remaining shopping for these dinners." : "Plan a few dinners first."}</strong><p>{hasPlan ? "Known quantities are covered or the meals have been cooked." : "Choose dinners to build your shopping totals."}</p><button className="primary-button" onClick={goPlan}>Go to weekly plan</button></div>}
      {focusedDinner && <ShoppingExport items={toBuy} week={week} dinner={focusedDinner} />}
    </section>
  </div>;
}

export function DinnerAmounts({ meal, patch }: { meal: PlannedMeal; patch: (patch: DinnerAmountsPatch) => void }) {
  const date = meal.date;
  const immutable = meal.locked || meal.status === "cooked";
  if (!meal.recipe) return null;
  const baseline = { ...meal, ingredientOverrides: {} };
  function yieldChange(baseServings: number | null) {
    const batches = mealScale(meal);
    return {
      baseServings,
      servings: baseServings ? baseServings * batches : null,
      batches,
    };
  }
  function yieldProblem(text: string) {
    const baseServings = text.trim() ? Number(text) : null;
    if (baseServings !== null && (!Number.isSafeInteger(baseServings) || baseServings < 1 || baseServings > 10_000)) return "Enter a whole source yield from 1 to 10000.";
    const next = yieldChange(baseServings);
    const amount = baseServings ? next.servings! : next.batches;
    const limits = DINNER_AMOUNT_LIMITS[baseServings ? "servings" : "batches"];
    const steps = (amount - limits.min) / limits.step;
    const nearest = limits.min + Math.round(steps) * limits.step;
    if (nearest < limits.min || nearest > limits.max || Math.abs(amount - nearest) > 0.000001) {
      return baseServings
        ? "Use a batch size that gives 1–100 whole servings before recording this yield."
        : "Adjust dinner servings to give 0.25–20 batches in quarter-batch increments before clearing the yield.";
    }
    return "";
  }
  return <section className="dinner-amount-editor">
    {immutable && <p className="quantity-note">This dinner is {meal.status === "cooked" ? "cooked" : "locked"}; its saved amounts cannot be edited.</p>}
                <label>Original recipe servings (if known)<ValidatedInput type="number" min={1} max={10000} step={1} allowEmpty validate={yieldProblem} resetKey={meal.baseServings ? `servings:${meal.servings}` : `batches:${meal.batches}`} placeholder="Unknown" aria-label={`Original servings ${dateLabel(date)}`} value={meal.baseServings ?? ""} disabled={Boolean(immutable)} onCommit={(text) => {
                  const baseServings = text.trim() ? Number(text) : null;
                  const next = yieldChange(baseServings);
                  // Validation permits whole servings and quarter batches; normalize floating-point residue.
                  patch({ ...next, servings: next.servings === null ? null : Math.round(next.servings), batches: baseServings ? next.batches : Math.round(next.batches / DINNER_AMOUNT_LIMITS.batches.step) * DINNER_AMOUNT_LIMITS.batches.step });
                }} /></label>
                <p>{meal.baseServings ? "Amounts scale to your serving count." : "Servings are unknown, so quantities use recipe batches."} Enter a final amount below to correct any ingredient. Source wording stays unchanged.</p>{(meal.planningIngredients ?? meal.recipe!.ingredients).map((ingredient, index) => {
                const parsed = plannedIngredientMeasure(baseline, index, ingredient);
                const scaled = parsed ? formatMeasure(parsed.quantity * mealScale(meal), parsed.unit) : ingredient.measure;
                return <label key={index}>{ingredient.name}<small>{mealAmountLabel(baseline, index)} · Baseline: {scaled || "Amount needs review"}</small><ValidatedInput validate={measureInputProblem} value={meal.ingredientOverrides[String(index)] ?? ""} placeholder={scaled || "Amount needs review"} aria-label={`${ingredient.name} amount ${dateLabel(date)}`} disabled={Boolean(immutable)} onCommit={(value) => {
                  const overrides = { ...meal.ingredientOverrides };
                  if (value.trim()) overrides[String(index)] = value;
                  else delete overrides[String(index)];
                  patch({ ingredientOverrides: overrides });
                }} />{Object.hasOwn(meal.ingredientOverrides, String(index)) && <small>Dinner override · final amount for this dinner</small>}{meal.planningIngredients && ingredient.name !== meal.recipe!.ingredients[index].name && <small>Source: {meal.recipe!.ingredients[index].measure} {meal.recipe!.ingredients[index].name}</small>}</label>;
              })}
  </section>;
}
