"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChefResponse } from "../lib/chef-request";
import type { DinnerCandidate } from "../lib/dinner-candidates";
import type { PantryStock } from "../lib/kitchen-types";
import { groupPantryBatches } from "../lib/pantry-browser";
import type { PantryRecipeFit } from "../lib/pantry-recipe-fit";
import type { recipePantryDetails } from "../lib/recipe-browser";
import type { RecipeEligibility } from "../lib/recipe-constraints";
import type { Recipe, RecipeMetadata } from "../lib/recipe-types";
import { ChefGrounding, recipeEvidenceExcerpt } from "./ChefGrounding";
import { ChefAnswerContent } from "./CookingTechniqueReferences";
import { RecipeCard } from "./RecipeCard";

export type { ChefResponse };

export function ChefView({
  dinnerContext, useSoon, pinnedRecipe, turns, refinements, changeRefinements,
  pantry,
  pantryItems,
  pantryDraft,
  setPantryDraft,
  query,
  composerError,
  setQuery,
  addPantryItem,
  pantryError,
  reviewPantryItem,
  askChef,
  askingChef, refining,
  cancelChef,
  chefResult,
  chefError,
  retryChef,
  recipes, instantCandidates, rankingPending, rankingError, retryRanking,
  catalogState,
  catalogEmpty,
  retryCatalog,
  openRecipe,
  askAboutRecipe,
  addRecipeToPlan,
  addLabel,
  detailsFor,
  fitFor,
  eligibilityFor,
  metadataForRecipe,
}: {
  dinnerContext: ReactNode;
  useSoon: ReactNode;
  pinnedRecipe: Recipe | null;
  turns: Array<{ query: string; answer: string }>;
  refinements: string[];
  changeRefinements: (values: string[]) => void;
  pantry: string[];
  pantryItems: PantryStock[];
  pantryDraft: string;
  setPantryDraft: (value: string) => void;
  query: string;
  composerError: string;
  setQuery: (value: string) => void;
  addPantryItem: (value?: string) => boolean;
  pantryError: string;
  reviewPantryItem: (id: string) => void;
  askChef: (prompt?: string) => Promise<void>;
  askingChef: boolean;
  refining: boolean;
  cancelChef: () => void;
  chefResult: ChefResponse | null;
  chefError: string;
  retryChef: () => void;
  recipes: Recipe[];
  instantCandidates: DinnerCandidate[] | null;
  rankingPending: boolean;
  rankingError: boolean;
  retryRanking: () => void;
  catalogState: "loading" | "ready" | "error";
  catalogEmpty: boolean;
  retryCatalog: () => void;
  openRecipe: (recipe: Recipe) => void;
  askAboutRecipe: (recipe: Recipe) => void;
  addRecipeToPlan: (recipe: Recipe) => void;
  addLabel: string;
  detailsFor: (recipe: Recipe) => ReturnType<typeof recipePantryDetails>;
  fitFor?: (recipe: Recipe) => PantryRecipeFit;
  eligibilityFor: (recipe: Recipe) => RecipeEligibility;
  metadataForRecipe: (recipe: Recipe) => RecipeMetadata | undefined;
}) {
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const pantryGroups = groupPantryBatches(pantryItems);
  const answerRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!chefResult) return;
    const frame = requestAnimationFrame(() => { answerRef.current?.focus({ preventScroll: true }); answerRef.current?.scrollIntoView({ block: "start", behavior: "instant" }); });
    return () => cancelAnimationFrame(frame);
  }, [chefResult]);
  useEffect(() => { if (pinnedRecipe) inputRef.current?.focus(); }, [pinnedRecipe]);

  const localPicks = instantCandidates !== null;
  const chefErrorNotice = chefError && <section className="inline-confirm chef-error" role="alert"><div><strong>Chef is unavailable</strong><p>{chefError}</p>{localPicks && recipes.length > 0 && <p>Your local pantry picks are still available below.</p>}</div><button className="secondary-button" disabled={askingChef} onClick={retryChef}>Retry Chef</button></section>;
  const recipeSection = !askingChef && (!chefResult || chefResult.recommendations.length > 0 && recipes.length > 0) && <section className="recipe-section">
    <div className="section-heading">
      <div>
        <h3>{chefResult ? "Your chef’s shortlist" : pantry.length ? "Pantry picks" : "Dinner ideas"}</h3>
        {chefResult?.retrieval && <p>{chefResult.retrieval.catalogCount} approved recipes searched. {chefResult.generation === "ai" ? "Chef recommendations" : "catalog suggestions"}</p>}
      </div>
    </div>

    <div className="recipe-grid">
      {recipes.slice(0, 3).map((recipe, index) => (
        <RecipeCard
          key={recipe.id}
          recipe={recipe}
          details={detailsFor(recipe)}
          pantryFit={fitFor?.(recipe)}
          dietUnknowns={eligibilityFor(recipe).dietUnknowns}
          recommendation={chefResult?.recommendations.find((item) => item.recipeId === recipe.id)}
          readiness={chefResult?.readinessByRecipeId?.[recipe.id]}
          evidence={chefResult ? recipeEvidenceExcerpt(chefResult, recipe) : undefined}
          metadata={metadataForRecipe(recipe)}
          candidate={instantCandidates?.[index]}
          featured={index === 0}
          open={() => openRecipe(recipe)}
          askAboutRecipe={() => askAboutRecipe(recipe)}
          add={() => addRecipeToPlan(recipe)}
          addLabel={addLabel}
        />
      ))}
    </div>
    {!chefResult && catalogState === "loading" ? <div className="empty-state" role="status"><strong>Loading your recipe collection…</strong></div>
      : !chefResult && catalogState === "error" ? <div className="empty-state" role="alert"><strong>The recipe collection could not load.</strong><p>Your saved dinners are unchanged.</p><button className="primary-button" onClick={retryCatalog}>Retry recipes</button></div>
      : localPicks && rankingPending ? <div className="empty-state" role="status"><strong>Checking pantry amounts for dinner…</strong></div>
      : localPicks && rankingError ? <div className="empty-state" role="alert"><strong>Dinner estimates could not load.</strong><button className="secondary-button" onClick={retryRanking}>Retry dinner estimates</button></div>
      : localPicks && chefError && !recipes.length ? <div className="empty-state"><strong>No local dinner fits this request.</strong><p>Start a new dinner search or adjust your requirements.</p></div>
      : !chefResult && !recipes.length ? <div className="empty-state"><strong>{catalogEmpty ? "Your recipe collection is empty." : "Your saved exclusions hide the available recipes."}</strong><p>{catalogEmpty ? "Import approved recipes to see dinner ideas." : "Keep your exclusions and review the available recipe collection."}</p></div>
      : !recipes.length && (
      <div className="empty-state">
        <strong>{chefResult?.outcome === "no_match" ? "No relevant recipe found." : "No recipes to show."}</strong>
        <p>{chefResult?.outcome === "constraints_unsatisfied" ? "Keep your exclusions and review the available recipe collection." : "Try a different dish or a broader dinner request."}</p>
      </div>
    )}
  </section>;

  return (
    <>
      <div className={localPicks ? "dinner-spread chef-first-picks" : "dinner-spread"}>
        <section className={`chef-search ${chefResult || pinnedRecipe ? "has-results" : ""}`} aria-label="Ask Chef">
          {!chefResult && !pinnedRecipe && !refining && <div className="chef-welcome"><h2>What would you like to cook?</h2></div>}
          {pinnedRecipe && <strong className="chef-topic">Questions about {pinnedRecipe.title}</strong>}
          {!pinnedRecipe && refining && <strong className="chef-refinement-title">Refine your dinner ideas</strong>}
          <form className="chef-composer" onSubmit={(event) => { event.preventDefault(); void askChef(query); }}>
            <label htmlFor="chef-query">{pinnedRecipe ? "Follow-up question" : "Dinner request"}</label>
            <textarea ref={inputRef} id="chef-query" value={query} rows={2} maxLength={1000}
              aria-invalid={Boolean(composerError)} aria-describedby={`chef-question-help${composerError ? " chef-composer-error" : ""}`}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && query.trim()) { event.preventDefault(); void askChef(query); } }}
              placeholder={pinnedRecipe ? "e.g. What does step 1 mean?" : refining ? "e.g. Without fish, vegetarian, or within 30 minutes" : "e.g. What can I cook with rice and tomatoes?"} />
            <p className="quantity-note chef-question-help" id="chef-question-help">{pinnedRecipe
              ? "Ask about ingredients, a numbered step, or a substitution. Use New dinner search when you want a different meal."
              : refining ? "Add a requirement to narrow these ideas. For cooking questions, choose Ask about this recipe on a card."
              : "Include any requirements, or leave this blank to use your pantry."}</p>
            <div className="composer-bottom"><span>{pinnedRecipe ? "Answers stay with this recipe" : pantry.length ? `${pantry.length} ${pantry.length === 1 ? "ingredient" : "ingredients"} in your pantry` : "No pantry items yet. You can still choose dinner."}</span>
              <button className="primary-button" disabled={askingChef || Boolean(composerError) || Boolean((pinnedRecipe || refining) && !query.trim())}>{askingChef ? "Checking recipes…" : pinnedRecipe ? "Ask recipe question" : refining ? "Update dinner ideas" : "Find my dinner"}</button>
              {askingChef && <button className="secondary-button" type="button" onClick={cancelChef}>Cancel request</button>}
            </div>
            {composerError && <p id="chef-composer-error" role="alert">{composerError}</p>}
          </form>
          {refinements.length > 0 && <div className="chip-row chef-refinements" aria-label="Dinner refinements">{refinements.map((filter) => <button className="ingredient-chip" key={filter} onClick={() => changeRefinements(refinements.filter((item) => item !== filter))} aria-label={`Remove refinement ${filter}`}>{filter} ×</button>)}</div>}
          {!pinnedRecipe && refinements.length >= 6 && <p className="quantity-note">Six refinements are active. Remove one or start a new dinner search to change these choices. You can still ask a recipe question.</p>}
        </section>
        <div className="dinner-margin">{dinnerContext}{!localPicks && useSoon}</div>
        {localPicks && <>
          <div className="chef-first-results">{chefErrorNotice}{recipeSection}</div>
          <div className="dinner-margin chef-first-use-soon">{useSoon}</div>
        </>}
      </div>
      {askingChef && <p className="grounding-intro" role="status">Searching recipes and checking their sources…</p>}
      {!localPicks && chefErrorNotice}
      {chefResult && (
        <section ref={answerRef} tabIndex={-1} className="chef-answer" aria-live="polite" aria-label="Chef answer">
          <div className="chef-stamp">{chefResult.answerKind === "planning_quantities" ? "Dinner amounts" : chefResult.answerKind === "recipe_guidance" ? "Recipe guidance" : chefResult.cookingTip ? "Recipe and AI cooking tip" : chefResult.resolvedContext?.purpose === "cooking" && chefResult.generation === "catalog_fallback" ? "Cooking reference" : chefResult.generation === "ai" ? "AI + sources" : "Catalog results"}</div>
          <div>
            <p className="chef-request">{chefResult.requestQuery}</p>
            <ChefAnswerContent result={chefResult} />
            {chefResult.answerStatus === "unsupported" && <strong className="answer-status">Question not established by this source</strong>}
            {chefResult.answerStatus === "unverified" && <><strong className="answer-status">AI answer withheld. Check original evidence.</strong><button className="secondary-button" disabled={askingChef} onClick={retryChef}>Retry answer</button></>}
            {chefResult.answerStatus === "needs_clarification" && <strong className="answer-status">{chefResult.answerKind === "planning_quantities" ? "Clarify the ingredient or review its amount" : "Choose a recipe or clarify your question"}</strong>}
            {chefResult.chefChanges.map((change, index) => <div className="advisory-change" key={index}><strong>Suggested change. Original recipe unchanged.</strong><p>{change.change}</p><small>{change.reason}</small></div>)}
            {chefResult.warnings.map((warning) => <small key={warning}>{warning}</small>)}
          </div>
        </section>
      )}

      {chefResult && <ChefGrounding result={chefResult} openRecipe={openRecipe} />}
      {!localPicks && recipeSection}
      <section className="pantry-strip">
        <div className="section-heading compact">
          <div>
            <h3>Your pantry</h3>
          </div>
          <button
            className="text-button"
            type="button"
            aria-expanded={quickAddOpen}
            aria-controls="chef-pantry-quick-add"
            onClick={() => setQuickAddOpen((open) => !open)}
          >
            {quickAddOpen ? "Close" : "+ Add ingredient"}
          </button>
        </div>
        {quickAddOpen && (
          <form
            className="pantry-quick-add"
            id="chef-pantry-quick-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (!pantryDraft.trim()) return;
              if (addPantryItem()) setQuickAddOpen(false);
            }}
          >
            <textarea
              autoFocus
              rows={2}
              aria-label="Ingredient name"
              aria-invalid={Boolean(pantryError)} aria-describedby={pantryError ? "chef-pantry-error" : undefined}
              value={pantryDraft}
              onChange={(event) => setPantryDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setQuickAddOpen(false);
              }}
              placeholder="e.g. spinach"
            />
            <button className="primary-button" type="submit">Add to pantry</button>
          </form>
        )}
        {pantryError && <p id="chef-pantry-error" role="alert">{pantryError}</p>}
        <div className="chip-row">
          {pantryGroups.slice(0, 8).map((group) => (
            <button className="ingredient-chip" key={group.key} onClick={() => reviewPantryItem(group.batches[0].id)} aria-label={`Review pantry ${group.name}`} title="Review pantry batches">
              {group.name}<small>{group.batches.length} {group.batches.length === 1 ? "batch" : "batches"}</small>
            </button>
          ))}
          {pantryGroups.length > 8 && <span className="more-chip">+{pantryGroups.length - 8} ingredients</span>}
        </div>
      </section>

      {turns.length > 1 && <details className="chef-history"><summary>Earlier questions ({turns.length - 1})</summary>{turns.slice(0, -1).map((turn, index) => <div key={index}><strong>{turn.query}</strong><p>{turn.answer}</p></div>)}</details>}
      <details className="grounding-help"><summary>How source-grounded cooking works</summary><p>Chef retrieves recipes from your approved collection before answering. Open “How Chef found this” to see the search, original evidence, and whether an answer was checked. Proposed changes stay separate from source recipes.</p></details>
    </>
  );
}
