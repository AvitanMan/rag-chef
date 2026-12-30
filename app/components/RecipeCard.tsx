"use client";

/* eslint-disable @next/next/no-img-element -- Recipe images come from source adapters with dynamic hostnames. */

import type { ChefRecommendation } from "../lib/chef-schema";
import type { DinnerCandidate } from "../lib/dinner-candidates";
import { isEverydayRecipe, recipeIntroduction } from "../lib/everyday-collection";
import type { PantryDinnerMatch } from "../lib/pantry-dinner";
import type { PantryRecipeFit } from "../lib/pantry-recipe-fit";
import { canonicalIngredient, normalizePlanningIngredient, pastaFitsShape, type MealReadiness } from "../lib/quantities";
import { recipeCompleteness, type recipePantryDetails } from "../lib/recipe-browser";
import { sourceLabel } from "../lib/recipe-presentation";
import type { Recipe, RecipeMetadata } from "../lib/recipe-types";
import { DinnerEstimate } from "./DinnerEstimate";
import { PantryPreparationNotes } from "./PantryPreparationNotes";

export function RecipeCard({
  askAboutRecipe,
  favorite, toggleFavorite,
  readiness, evidence, pantryFit, pantryPicks, candidate,
  recipe,
  details,
  featured,
  open,
  add, compare,
  addLabel = "Add to plan",
  dietUnknowns = [],
  recommendation,
  metadata,
}: {
  askAboutRecipe?: () => void;
  favorite?: boolean; toggleFavorite?: () => void;
  evidence?: string;
  pantryFit?: PantryRecipeFit;
  pantryPicks?: Pick<PantryDinnerMatch, "usesPicks" | "frozenPicks">;
  readiness?: MealReadiness;
  candidate?: DinnerCandidate;
  recipe: Recipe;
  details: ReturnType<typeof recipePantryDetails>;
  featured: boolean;
  open: () => void;
  add?: () => void;
  compare?: (trigger: HTMLButtonElement) => void;
  addLabel?: string;
  dietUnknowns?: string[];
  recommendation?: ChefRecommendation;
  metadata?: RecipeMetadata;
}) {
  const completeness = recipeCompleteness(recipe);
  const estimate = candidate?.readiness ?? readiness;
  const preparations = pantryFit?.preparations?.filter(item => !estimate || estimate.citrusReviews?.some(review => review.fruit === item.fruit
    && (review.availableCount > 0 || review.hasUncounted || review.stockMeasureToReview)));
  const pickedFood = new Set(pantryPicks?.usesPicks.length ? recipe.ingredients.filter(ingredient => {
    const key = canonicalIngredient(normalizePlanningIngredient(ingredient).name);
    return pantryPicks.usesPicks.some(pick => pick.key === key || pastaFitsShape(key, pick.key));
  }).map(ingredient => ingredient.name) : []);
  const supportingFood = pantryFit?.matchedFood.filter(name => !pickedFood.has(name)) ?? [];
  const title = <button className="recipe-title-button" onClick={open}>{recipe.title}</button>;
  const introduction = recipeIntroduction(recipe);
  const quality = <small className="recipe-quality">
    <span>{recipe.servings ? `${recipe.servings} source servings` : "Yield unknown, recipe batches"}</span>
    <span>{completeness.amountReviewCount ? `${completeness.amountReviewCount} amounts to review` : "Amounts quantified"}</span>
    {metadata?.totalMinutes != null && <span>{metadata.totalMinutes} min {metadata.provenance.totalMinutes?.basis === "source" ? "total" : "estimated"}</span>}
  </small>;
  const badges = <>
    {isEverydayRecipe(recipe) && <span className="core-badge">Everyday dinner, original recipe</span>}
    {metadata?.coreDinner && <span className="core-badge">Reviewed dinner</span>}
  </>;
  const dietary = dietUnknowns.length > 0 && <p className="diet-note">Diet not verified: {dietUnknowns.map((diet) => diet.replaceAll("_", " ")).join(", ")}</p>;
  const favoriteButton = toggleFavorite && <button className="text-button favorite-toggle" aria-pressed={Boolean(favorite)} aria-label={`${favorite ? "Remove favorite" : "Favorite"}: ${recipe.title}`} onClick={toggleFavorite}>{favorite ? "★ Saved" : "☆ Save favorite"}</button>;
  const choose = add && <button className="primary-button recipe-add-action" onClick={add} aria-label={`${addLabel}: ${recipe.title}`}>{addLabel}</button>;
  const names = pantryFit && <>
    {pantryPicks ? <>
      {supportingFood.length > 0 && <p><strong>Also have:</strong> {supportingFood.join(", ")}</p>}
      {pantryPicks.frozenPicks.length > 0 && <p><strong>Also saved in freezer:</strong> {pantryPicks.frozenPicks.map(pick => pick.name).join(", ")}. Check preparation if using frozen stock.</p>}
    </> : <p><strong>Have:</strong> {pantryFit.matchedFood.length ? pantryFit.matchedFood.join(", ") : "No food ingredients matched yet."}</p>}
    <PantryPreparationNotes preparations={preparations} chickpeaChoices={pantryFit.chickpeaChoices} />
    <p><strong>Missing:</strong> {pantryFit.missingFood.filter(name => !pantryFit.inFreezer.includes(name) && !preparations?.some(item => item.ingredient === name) && !pantryFit.chickpeaChoices?.includes(name)).join(", ") || "No other food ingredients missing by name."}</p>
    {pantryFit.inFreezer.length > 0 && <p><strong>In freezer:</strong> {pantryFit.inFreezer.join(", ")}. Select these ingredients in Pantry to include them in suggestions; check any preparation needed.</p>}
    {pantryFit.missingSeasonings.some(name => !pantryFit.inFreezer.includes(name)) && <p><strong>Also check:</strong> {pantryFit.missingSeasonings.filter(name => !pantryFit.inFreezer.includes(name)).join(", ")}</p>}
    <small>{candidate ? "Ingredient names matched" : "Names only. Amounts not checked."}</small>
  </>;
  return (
    <article className={`recipe-card ${featured ? "featured" : ""} ${candidate ? "measured-recipe" : ""}`}>
      <header className="recipe-index-heading">
        <div className="measured-recipe-heading"><h3>{title}</h3>{favoriteButton}</div>
        {!candidate && <p className="recipe-meta">{recipe.cuisine || recipe.category}</p>}
        {recipe.image && !candidate && <button className="recipe-image" onClick={open} aria-label={`Open ${recipe.title}`}><img src={recipe.image} alt="" loading="lazy" /></button>}
      </header>
      <div className="recipe-card-body">
        {candidate ? <>
          {pantryPicks && <p className="recipe-picks"><strong>{pantryFit?.chickpeaChoices?.length ? "Matches your picks:" : "Uses your picks:"}</strong> {pantryPicks.usesPicks.map(pick => pick.name).join(", ")}</p>}
          {dietary}
          <DinnerEstimate compact {...candidate} choice={choose}>
            <div className="recipe-pantry-fit">{names}</div>
            {quality}{badges}
            {introduction && <p className="recipe-description">{introduction}</p>}
            {recipe.image && <button className="recipe-image" onClick={open} aria-label={`Open ${recipe.title}`}><img src={recipe.image} alt="" loading="lazy" /></button>}
          </DinnerEstimate>
        </> : <>
          {introduction && <p className="recipe-description">{introduction}</p>}
          {badges}
          {pantryFit && <div className="recipe-pantry-fit">{names}</div>}
          {!estimate && !pantryFit && <><p className="pantry-coverage">{details.matched.length} of {details.total} ingredients in pantry</p><PantryPreparationNotes preparations={details.preparations} chickpeaChoices={details.chickpeaChoices} /><small className="coverage-note">Names only. Amounts not checked.</small></>}
          {dietary}{quality}
          {estimate && <DinnerEstimate readiness={estimate} />}
        </>}
        {evidence && <blockquote className="card-source-excerpt"><small>Recipe excerpt</small>{evidence}</blockquote>}
        {!candidate && choose}
        {recommendation && <div className="recommendation-details">{recommendation.matchReason && <p className="match-reason"><strong>Why this match:</strong> {recommendation.matchReason}</p>}{recommendation.reason !== recommendation.matchReason && <p>{recommendation.reason}</p>}<p className="quantity-note" hidden={Boolean(estimate)}>{recommendation.missingIngredients.length ? `Missing ingredient names: ${recommendation.missingIngredients.join(", ")}` : "All ingredient names match your pantry; check quantities before cooking."}</p></div>}
      </div>
      <div className="recipe-footer">
        <a href={recipe.sourceUrl} target={recipe.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer" onClick={(event) => event.stopPropagation()}>
          Source: {sourceLabel(recipe)}
        </a>
        <button className="text-button" onClick={open} aria-label={`View ${recipe.title}`}>View recipe</button>
        {compare && <button className="text-button" onClick={event => compare(event.currentTarget)} aria-label={`Compare ${recipe.title}`}>Compare dinners</button>}
        {askAboutRecipe && <button className="text-button recipe-question-action" onClick={askAboutRecipe} aria-label={`Ask about ${recipe.title}`}>Ask about this recipe</button>}
      </div>
    </article>
  );
}
