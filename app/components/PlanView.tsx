"use client";

/* eslint-disable @next/next/no-img-element -- Source recipe images are dynamic. */

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { dateLabel } from "../lib/date-label";
import type { DinnerAmountsPatch, KitchenCommandSender } from "../lib/kitchen-commands";
import { addDateDays, weekStart } from "../lib/kitchen-state";
import { DINNER_AMOUNT_LIMITS, mealScale, type PlannedMeal } from "../lib/kitchen-types";
import { resolvedMealIngredients } from "../lib/quantities";
import type { Recipe } from "../lib/recipe-types";
import { DinnerAmounts } from "./DinnerAmounts";
import { ReplaceDinnerDialog } from "./ReplaceDinnerDialog";
import { ValidatedInput } from "./ValidatedInput";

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
  const patchMeal = (date: string, expectedMealId: string, patch: DinnerAmountsPatch) => command({ type: "ChangeDinnerAmounts", date, expectedMealId, patch });
  const count = dates.filter((date) => meals[date]).length;
  const needsReview = dates.filter((date) => {
    const meal = meals[date];
    return meal && meal.status !== "cooked" && (!meal.recipe || resolvedMealIngredients(meal).some(item => item.needsReview));
  });

  return (
    <>
      {today && weekStart(today) === week && <section className="panel today-summary" aria-label="Today’s dinner">
        <div className="today-dinner"><h2>{meals[today]?.title ?? "What’s for dinner tonight?"}</h2><time dateTime={today}>Today, {dateLabel(today)}</time>
          {meals[today] && <small>{meals[today].status === "cooked" ? "Cooked" : meals[today].servings ? `${meals[today].servings} servings` : `${mealScale(meals[today])} recipe batches`}{meals[today].locked ? ", locked" : ""}</small>}
        </div>
        <div className="today-actions">{!meals[today] ? <button className="primary-button" onClick={() => chooseDay(today)}>Choose tonight’s dinner</button> : <>
          {meals[today].recipe && meals[today].status !== "cooked" && <button className="primary-button" onClick={() => cookMeal(today)}>Cook this dinner</button>}
          {!meals[today].locked && meals[today].status !== "cooked" && <button className="text-button" onClick={() => chooseDay(today)}>Change</button>}
          {meals[today].status === "cooked" && meals[today].recipe && <button className="text-button" onClick={() => openMeal(today)}>View cooked dinner</button>}
        </>}
          <button className="text-button" aria-label="Review shopping" onClick={goShopping}>Review shopping{shoppingCount ? ` (${shoppingCount} to buy)` : ""}</button>
        </div>
      </section>}
      <section className="week-navigation" aria-label="Plan week">
        <div className="week-range">
          <button className="secondary-button" aria-label="Previous week" onClick={() => setWeek(addDateDays(week, -7))}><span className="week-chevron previous" aria-hidden="true" /></button>
          <strong>{dateLabel(week, { month: "long", day: "numeric", year: "numeric" })} to {dateLabel(dates[6], { month: "short", day: "numeric" })}</strong>
          <button className="secondary-button" aria-label="Next week" onClick={() => setWeek(addDateDays(week, 7))}><span className="week-chevron next" aria-hidden="true" /></button>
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
            <div className="agenda-entry">
              {recipe ? <>
                {recipe.image && <button className="day-image" onClick={() => openMeal(date)} aria-label={`View photo of ${meal.title}`}><img src={recipe.image} alt="" /></button>}
                <button className="day-recipe-title" onClick={() => openMeal(date)} aria-label={`Open ${meal.title} on ${dateLabel(date)}`}>{meal.title}</button>
              </> : meal && <div className="missing-recipe"><strong>{meal.title}</strong><p>Recipe unavailable. Choose a replacement to recover its shopping amounts.</p></div>}
              {!immutable && <button className="text-button" onClick={() => chooseDay(date)} aria-label={`${meal ? "Change dinner" : "Choose dinner"} ${dateLabel(date)}`}>{meal ? "Change dinner" : "Choose dinner"}</button>}
              {meal && planningReasons[meal.id] && <p className="quantity-note">{planningReasons[meal.id]}</p>}
            </div>
            {meal && <>
              <div className="agenda-portions">
                <div className="meal-amounts">
                  {meal.baseServings ? <label>Cook for<ValidatedInput type="number" {...DINNER_AMOUNT_LIMITS.servings} aria-label={`Servings ${dateLabel(date)}`} value={meal.servings ?? meal.baseServings} disabled={Boolean(immutable)} onCommit={(value) => patchMeal(date, meal.id, { servings: Number(value) })} /><span>servings</span></label> : <label>Recipe batches<ValidatedInput type="number" {...DINNER_AMOUNT_LIMITS.batches} aria-label={`Batches ${dateLabel(date)}`} value={meal.batches} disabled={Boolean(immutable)} onCommit={(value) => patchMeal(date, meal.id, { batches: Number(value) })} /></label>}
                </div>
                {recipe && meal.status === "planned" && <button className="secondary-button" onClick={() => cookMeal(date)} aria-label={`Cook ${meal.title} ${dateLabel(date)}`}>Cook</button>}
                {meal.status === "cooked" && <button className="text-button" onClick={() => undoCooked(date)}>Undo cooked</button>}
              </div>
              <div className="agenda-details">
                {recipe && <details id={`amounts-${date}`} className="meal-review" open={reviewDate === date} onToggle={(event) => { if (event.currentTarget.open) setReviewDate(date); else setReviewDate((current) => current === date ? null : current); }}><summary>Adjust amounts</summary>
                  <DinnerAmounts meal={meal} patch={(patch) => patchMeal(date, meal.id, patch)} /></details>}
                <details className="meal-more"><summary>More options</summary><div className="meal-controls">
                  {recipe && meal.status === "planned" && <button className="text-button" onClick={() => markCooked(date)}>Mark cooked without cooking mode</button>}
                  {meal.status !== "cooked" && <><button className="text-button" onClick={() => command({ type: "SetDinnerLocked", date, expectedMealId: meal.id, locked: !meal.locked })}>{meal.locked ? "Unlock" : "Lock"}</button><button className="text-button" disabled={meal.locked} onClick={() => removeMeals([date])}>Remove</button></>}
                </div>
                {recipe && <label className="copy-meal">Copy dinner to<select aria-label={`Copy ${dateLabel(date)} dinner`} value="" onChange={(event) => { if (event.target.value) requestChoice(event.target.value, recipe, meal); }}><option value="">Choose day…</option>{dates.filter((target) => target !== date && !meals[target]?.locked && meals[target]?.status !== "cooked").map((target) => <option key={target} value={target}>{dateLabel(target)}{meals[target] ? " (replace)" : ""}</option>)}</select></label>}
                </details>
              </div>
            </>}
          </article>;
        })}
      </section>
      {(!today || weekStart(today) !== week) && <div className="plan-footer"><button className="primary-button" onClick={goShopping}>Review shopping</button></div>}
      {pending && <ReplaceDinnerDialog mode="copy" meals={meals} date={pending.date} expectedId={pending.expectedId}
        title={pending.recipe.title} close={() => setPending(null)}
        confirm={() => { if (chooseMeal(pending.date, pending.recipe, pending.template, pending.expectedId)) setPending(null); }} />}
    </>
  );
}
