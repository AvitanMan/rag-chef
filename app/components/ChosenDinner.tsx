"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { isDinnerFullyCovered } from "../lib/dinner-candidates";
import type { DinnerAmountsPatch } from "../lib/kitchen-commands";
import type { CitrusFruit, PlannedMeal } from "../lib/kitchen-types";
import { DINNER_AMOUNT_LIMITS, mealScale } from "../lib/kitchen-types";
import { pantryDeductionAmounts } from "../lib/pantry-browser";
import { pantryLocationLabel } from "../lib/pantry-location";
import { CHICKPEA_CAN_NAME, chickpeaFormMeasure, type ChickpeaReview, type MealReadiness } from "../lib/quantities";
import type { RecipeEligibility } from "../lib/recipe-constraints";
import { ValidatedInput } from "./ValidatedInput";
import { CitrusPreparationReview, fruitCount, type SaveCitrusChoice } from "./CitrusPreparationReview";
import { ChickpeaFormReview, ChickpeaPreparationNote, UnidentifiedChickpeas, type IdentifyChickpeaBatch, type SaveChickpeaChoice } from "./ChickpeaFormReview";
import { dateLabel } from "../lib/date-label";
import { DinnerAmounts } from "./DinnerAmounts";

export function ChosenDinner({ meal, today, readiness, eligibility, patch, saveCitrus, saveChickpea, identifyBatch, cook, change, details, shop, undo, favorite, toggleFavorite, methods, selectMethod, cancelMethod, methodsOpen, heading, focusOnMount }: {
  heading: RefObject<HTMLHeadingElement | null>;
  focusOnMount: boolean;
  meal: PlannedMeal; today: string; readiness: MealReadiness | null;
  eligibility?: RecipeEligibility;
  saveCitrus: SaveCitrusChoice;
  saveChickpea: SaveChickpeaChoice;
  identifyBatch: IdentifyChickpeaBatch;
  patch: (patch: DinnerAmountsPatch) => void; cook: () => void; change: () => void;
  details: () => void; shop: () => void; undo: () => void;
  favorite: boolean; toggleFavorite: () => void;
  methods: Array<{ title: string; steps: string[] }>; selectMethod: (index: number) => void;
  methodsOpen: boolean; cancelMethod: () => void;
}) {
  const focusOnEntry = useRef(focusOnMount);
  const [adjusting, setAdjusting] = useState(false);
  const [reviewFruit, setReviewFruit] = useState<CitrusFruit | null>(null);
  const citrusReturnFocus = useRef<HTMLElement | null>(null);
  const [chickpeaSnapshot, setChickpeaSnapshot] = useState<ChickpeaReview | null>(null);
  const chickpeaReturnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focusOnEntry.current) return;
    heading.current?.closest(".chosen-dinner")?.scrollIntoView({ block: "start", behavior: "instant" });
    heading.current?.focus({ preventScroll: true });
  }, [heading]);
  const cooked = meal.status === "cooked";
  const coveredLabel = readiness?.citrusReviews?.some(review => review.status === "confirmed")
    ? "Covered with your confirmed fruit choice." : "Known quantities are covered.";
  const cookingAction = methodsOpen ? <section className="method-picker" aria-label="Choose cooking method">
    <h3>Choose a cooking method</h3>
    {methods.map((method, index) => <button className="primary-button" key={index} onClick={() => selectMethod(index)}>Cook with {method.title}</button>)}
    <button className="text-button" onClick={cancelMethod}>Cancel method selection</button>
  </section> : meal.recipe && <button className="primary-button" onClick={cook} disabled={!methods.length}>{cooked ? "Start cooking again" : "Cook dinner"}</button>;
  return <section className="panel chosen-dinner" aria-label="Chosen dinner">
    <h2 ref={heading} tabIndex={-1}>{meal.title}</h2>
    <p className="dinner-byline"><span>{meal.date === today ? "Tonight’s dinner" : `Dinner for ${dateLabel(meal.date)}`}</span> <span>{meal.servings ? `${meal.servings} servings` : `${mealScale(meal)} recipe batches`}</span>{meal.locked && <span>Locked</span>}{meal.status === "cooked" && <span>Cooked</span>}</p>
    {eligibility && !eligibility.eligible && <p className="diet-note" role="alert">This saved recipe conflicts with your current requirements. {eligibility.reasons.join(" ")}</p>}
    {Boolean(eligibility?.dietUnknowns.length) && <p className="diet-note">Diet not verified: {eligibility!.dietUnknowns.map(diet => diet.replaceAll("_", " ")).join(", ")}</p>}
    {cooked ? <>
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
      <div className="dinner-actions">
        <button className="secondary-button" onClick={undo}>Undo cooked</button>
        {meal.recipe && <button className="secondary-button" aria-pressed={favorite} onClick={toggleFavorite}>
          {favorite ? "Remove favorite" : "Save favorite"}
        </button>}
      </div>
      {meal.recipe && <div className="dinner-actions">{cookingAction}<span className="quantity-note">Uses original recipe quantities.</span></div>}
    </> : <>
      {readiness && <section className="dinner-needs" aria-label="Dinner shopping needs"><h3>What’s missing?</h3>
        <p>{readiness.coveredCount} covered, {readiness.partialCount} partial, {readiness.missingCount} missing, {readiness.reviewCount} need review</p>
        <p className="quantity-note">{readiness.citrusReviews?.length || readiness.chickpeaReviews?.length ? "Includes pantry reservations for this week’s dinners." : "After reserving stock for your other saved dinners this week."} Missing ingredients do not block cooking.</p>
        {readiness.personalAmountsApplied && <p className="quantity-note">Includes captured personal amounts scaled for this dinner.</p>}
        {readiness.shopping.length ? <ul>{readiness.shopping.map((item, index) => <li key={index}><strong>{item.name}</strong>: {item.measure}{item.needsReview && item.citrusReview?.status !== "check" && !item.chickpeaReview ? ", review amount" : ""}{item.preparationNote && <small>{item.preparationNote}</small>}</li>)}</ul> : <p>{isDinnerFullyCovered(readiness) ? coveredLabel : "No measured estimate available."}</p>}
        {readiness.chickpeaReviews?.map(review => <div className="chickpea-choice" key={review.ingredientIndex}>
          {review.form && <>
            <p>Using {review.useSavedAmount ? review.savedAmount : chickpeaFormMeasure(review, review.form)} {review.form === "canned" ? `of ${CHICKPEA_CAN_NAME}` : `${review.form} chickpeas`} for this dinner.</p>
            <ChickpeaPreparationNote meal={meal} review={review} form={review.form} />
          </>}
          <button type="button" className="secondary-button" onClick={event => {
            chickpeaReturnFocus.current = event.currentTarget;
            setChickpeaSnapshot(review);
          }}>{review.form ? "Change chickpea form" : "Choose chickpea form"}</button>
          {review.form && <UnidentifiedChickpeas batches={review.bareBatches} form={review.form} identify={identifyBatch} fallbackFocus={() => heading.current} />}
        </div>)}
        {readiness.citrusReviews?.map(review => <div className="citrus-choice" key={review.fruit}>
          {review.status === "automatic" || review.status === "confirmed"
            ? <p>Using {fruitCount(review.fruit, review.count!)} for {review.lines.map(line => line.name).join(" and ")}.</p>
            : review.status === "buy" && <p>Buying {review.lines.map(line => line.name).join(" and ")} for this dinner.</p>}
          <button type="button" className="secondary-button" onClick={event => {
            citrusReturnFocus.current = event.currentTarget;
            setReviewFruit(review.fruit);
          }}>{review.status === "check" ? `Use your ${review.fruit}s` : `Change ${review.fruit} choice`}</button>
        </div>)}
        {meal.citrusChoices?.filter(choice => !readiness.citrusReviews?.some(review => review.fruit === choice.fruit)).map(choice =>
          <div className="citrus-choice" key={choice.fruit}><p>This dinner’s saved {choice.fruit} choice is inactive with the current pantry.</p>
            <button className="text-button" disabled={meal.locked} onClick={() => {
              if (saveCitrus(choice, "remove")) queueMicrotask(() => heading.current?.focus());
            }}>Remove {choice.fruit} choice</button>
          </div>)}
      </section>}
      {reviewFruit && <CitrusPreparationReview meal={meal} fruit={reviewFruit}
        review={readiness?.citrusReviews?.find(review => review.fruit === reviewFruit)}
        save={saveCitrus} returnFocus={citrusReturnFocus} close={() => {
          if (!citrusReturnFocus.current?.isConnected) citrusReturnFocus.current = heading.current;
          setReviewFruit(null);
        }} />}
      {chickpeaSnapshot && <ChickpeaFormReview snapshot={chickpeaSnapshot} meal={meal}
        current={readiness?.chickpeaReviews?.find(review => review.ingredientIndex === chickpeaSnapshot.ingredientIndex)}
        save={saveChickpea} returnFocus={chickpeaReturnFocus} close={() => {
          if (!chickpeaReturnFocus.current?.isConnected) chickpeaReturnFocus.current = heading.current;
          setChickpeaSnapshot(null);
        }} />}
      {!meal.recipe && <p role="alert">This saved recipe is unavailable. Choose a replacement to recover its shopping amounts.</p>}
      <div className="dinner-actions">
        <button className="secondary-button" onClick={shop}>Shop for this dinner</button>
        {cookingAction}
        {!meal.locked && <button className="text-button" onClick={change}>Change dinner</button>}
      </div>
      {meal.recipe && <details open={adjusting} onToggle={event => setAdjusting(event.currentTarget.open)}><summary>Adjust amounts</summary>
        <label>{meal.baseServings ? "Servings" : "Recipe batches"}<ValidatedInput key={meal.baseServings ? "servings" : "batches"} aria-label="Dinner portions" type="number" {...DINNER_AMOUNT_LIMITS[meal.baseServings ? "servings" : "batches"]} value={meal.baseServings ? meal.servings ?? 1 : meal.batches} disabled={meal.locked} onCommit={text => { const value = Number(text); patch(meal.baseServings ? { servings: value } : { batches: value }); }} /></label>
        <DinnerAmounts meal={meal} patch={patch} />
      </details>}
    </>}
    <div className="dinner-secondary-actions">{meal.recipe && <button className="text-button" onClick={details}>Recipe details</button>}{meal.status === "cooked" && <button className="text-button" onClick={shop}>Weekly shopping</button>}</div>
  </section>;
}
