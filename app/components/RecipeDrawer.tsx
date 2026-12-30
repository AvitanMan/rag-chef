"use client";

/* eslint-disable @next/next/no-img-element -- Recipe images come from source adapters with dynamic hostnames. */

import { useMemo, useState, type ReactNode } from "react";
import type { ChefApiResponse } from "../lib/chef-schema";
import type { DinnerCandidate } from "../lib/dinner-candidates";
import { everydayDirections, recipeIntroduction } from "../lib/everyday-collection";
import { mealScale, type PantryStock, type PlannedMeal } from "../lib/kitchen-types";
import { ingredientMeasureText, mealAmountLabel, resolvedMealIngredients } from "../lib/quantities";
import { recipePantryDetails } from "../lib/recipe-browser";
import type { RecipeEligibility } from "../lib/recipe-constraints";
import { instructionSections, metricMeasure, sourceLabel } from "../lib/recipe-presentation";
import type { Recipe, RecipeMetadata } from "../lib/recipe-types";
import { DinnerEstimate } from "./DinnerEstimate";
import { Modal } from "./Modal";
import { PantryPreparationNotes } from "./PantryPreparationNotes";
import { dateLabel } from "../lib/date-label";

export function RecipeDrawer({
  favorite, toggleFavorite,
  personalAmountsEditor, viewDinner,
  askAboutRecipe,
  recipe,
  candidate,
  plannedMeal,
  pantry,
  metric,
  setMetric,
  chefResult,
  close,
  addToPlan,
  addLabel,
  selectionError, selectionUnavailable,
  start,
  eligibility,
  metadata,
}: {
  favorite?: boolean; toggleFavorite?: () => void;
  personalAmountsEditor?: ReactNode;
  viewDinner?: () => void;
  askAboutRecipe?: () => void;
  recipe: Recipe;
  candidate?: DinnerCandidate;
  plannedMeal?: PlannedMeal;
  pantry: readonly (string | PantryStock)[];
  metric: boolean;
  setMetric: (value: boolean) => void;
  chefResult: Pick<ChefApiResponse, "sourceFacts" | "chefChanges"> | null;
  close: () => void;
  addToPlan: () => void;
  addLabel: string;
  selectionError?: string; selectionUnavailable?: boolean;
  start: (steps: string[], method: string) => void;
  eligibility?: RecipeEligibility;
  metadata?: RecipeMetadata;
}) {
  const details = recipePantryDetails(recipe, pantry);
  const changes = chefResult?.chefChanges.filter((item) => item.recipeId === recipe.id) ?? [];
  const facts = chefResult?.sourceFacts.filter((item) => item.recipeId === recipe.id) ?? [];
  const directions = useMemo(() => instructionSections(recipe), [recipe]);
  const [directionIndex, setDirectionIndex] = useState(0);
  const activeDirection = directions[Math.min(directionIndex, directions.length - 1)];
  const authoredSteps = useMemo(() => activeDirection && everydayDirections(recipe, activeDirection.steps), [recipe, activeDirection]);
  const originalIngredients = <><div className="drawer-section-heading"><h3>{plannedMeal ? "Original ingredients" : "Ingredients"}</h3><div className="unit-toggle"><button aria-pressed={!metric} onClick={() => setMetric(false)}>Original</button><button aria-pressed={metric} onClick={() => setMetric(true)}>Metric</button></div></div>
    <ul className="ingredient-list">{recipe.ingredients.map((ingredient, index) => <li key={`${ingredient.name}-${index}`}><strong>{ingredient.name}</strong><small>{metricMeasure(ingredient.measure, metric)}</small></li>)}</ul></>;
  return (
    <Modal className="drawer-backdrop" labelledBy="recipe-title" close={close}>
      <article className="recipe-drawer">
        <header className="drawer-toolbar"><button className="drawer-close" onClick={close} aria-label="Close recipe">×</button></header>
        {recipe.image && <div className="drawer-hero"><img src={recipe.image} alt="" /></div>}
        <div className="drawer-content">
          <h2 id="recipe-title">{recipe.title}</h2>
          <p className="drawer-category">{recipe.category}</p>
          {candidate ? <DinnerEstimate compact {...candidate} /> : !selectionUnavailable && <><p className="drawer-pantry-match">{details.matched.length} of {details.total} ingredient names match your pantry. Amounts haven’t been checked.</p><PantryPreparationNotes preparations={details.preparations} chickpeaChoices={details.chickpeaChoices} /></>}
          {recipeIntroduction(recipe) && <p className="recipe-description">{recipeIntroduction(recipe)}</p>}
          {metadata?.coreDinner && <span className="core-badge">Core dinner, reviewed source record</span>}
          {eligibility && !eligibility.eligible && <p className="diet-note" role="alert">This recipe conflicts with your saved exclusions. Your saved dinner is unchanged. {eligibility.reasons.join(" ")}</p>}
          {Boolean(eligibility?.dietUnknowns.length) && <p className="diet-note">Diet not verified: {eligibility?.dietUnknowns.map((diet) => diet.replaceAll("_", " ")).join(", ")}</p>}
          {toggleFavorite && <button className="secondary-button" aria-pressed={Boolean(favorite)} onClick={toggleFavorite}>{favorite ? "Remove favorite" : "Save favorite"}</button>}
          {directions.length > 1 && (
            <div className="method-picker" aria-label="Choose cooking method">
              <span>Choose a method</span>
              <div>
                {directions.map((direction, index) => (
                  <button
                    type="button"
                    aria-pressed={index === directionIndex}
                    key={`${direction.title}-${index}`}
                    onClick={() => setDirectionIndex(index)}
                  >
                    {direction.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          {plannedMeal?.status === "cooked" && <p className="quantity-note">This dinner is already cooked. Starting again uses original recipe quantities; your saved dinner and pantry stay unchanged.</p>}
          {viewDinner && <button type="button" className="text-button" onClick={viewDinner}>View saved dinner</button>}
          {selectionError && <p role="alert" className="field-error">{selectionError}</p>}
          <div className="drawer-actions">{askAboutRecipe && <button className="secondary-button" onClick={askAboutRecipe}>Ask Chef about this recipe</button>}<button className="primary-button" onClick={() => activeDirection && start(activeDirection.steps, activeDirection.title)} disabled={!activeDirection}>{plannedMeal?.status === "cooked" ? "Start cooking again" : "Start cooking"}{activeDirection && directions.length > 1 ? ` using ${activeDirection.title}` : ""}</button><button className="secondary-button" disabled={selectionUnavailable || eligibility && !eligibility.eligible} onClick={addToPlan}>{addLabel}</button></div>
          <p className="drawer-source-link">Source: <a href={recipe.sourceUrl} target={recipe.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{sourceLabel(recipe)}</a></p>
          {plannedMeal ? <section className="planned-amounts" aria-label="Planned dinner ingredients"><h3>Ingredients for your dinner</h3><p className="quantity-note">{dateLabel(plannedMeal.date)}, {plannedMeal.servings ? `${plannedMeal.servings} servings` : `${mealScale(plannedMeal)} recipe batches`}. Final amounts for this dinner.{!authoredSteps && " Source directions below use original recipe quantities."}</p><ul className="ingredient-list">{resolvedMealIngredients(plannedMeal).map((ingredient, index) => {
            const amount = `${ingredientMeasureText(ingredient) || "Amount needs review"}${ingredient.needsReview && !ingredient.needsChickpeaChoice && mealScale(plannedMeal) !== 1 ? `, review for ${mealScale(plannedMeal)} batches` : ""}`;
            return <li key={index}><strong>{ingredient.name}</strong><small>{amount}
              {ingredient.preparationNote && <span className="amount-basis">{ingredient.preparationNote}</span>}
              <span className="amount-basis">{mealAmountLabel(plannedMeal, index)}</span></small></li>;
          })}</ul><details className="original-ingredients"><summary>Original recipe quantities</summary>{originalIngredients}</details></section> : originalIngredients}
          {personalAmountsEditor}
          <div className="directions-heading">
            <div><h3>Source directions</h3>{activeDirection && directions.length > 1 && <span>{activeDirection.title} method</span>}</div>
            <small>{activeDirection?.steps.length ?? 0} steps</small>
          </div>
          {activeDirection ? (
            <ol className="instruction-list">{(authoredSteps ?? activeDirection.steps).map((step, index) => <li key={`${recipe.id}-${activeDirection.title}-step-${index}`}><span>{index + 1}</span><p>{step}</p></li>)}</ol>
          ) : (
            <div className="empty-directions">No source directions are available for this recipe.</div>
          )}
          <div className="source-citation">
            <span>Source citation</span>
            {Boolean(recipe.sourceNotes?.length) && <section aria-label="Original source notes"><h3>Original source notes</h3>{recipe.sourceNotes!.map((note, index) => <p key={index}>{note}</p>)}</section>}
            <p>From <a href={recipe.sourceUrl} target={recipe.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{sourceLabel(recipe)}</a>.</p>
            {recipe.source.licenseUrl && <p>License: <a href={recipe.source.licenseUrl} target="_blank" rel="noreferrer">{recipe.source.licenseId || "Source license"}</a>.</p>}
            {recipe.source.attributionText && <p>{recipe.source.attributionText}</p>}
            {facts.length > 0 && (
              <ul className="source-facts">
                {facts.map((fact, index) => <li key={`${fact.fact}-${index}`}>{fact.fact}</li>)}
              </ul>
            )}
          </div>
          {changes.length > 0 && <section className="changes-panel"><h3>Chef’s changes</h3>{changes.map((change, index) => <div key={`${change.change}-${index}`}><strong>{change.change}</strong><p>{change.reason}</p></div>)}</section>}
        </div>
      </article>
    </Modal>
  );
}
