"use client";

import type { ReactNode } from "react";
import { EVERYDAY_RECIPES } from "../lib/everyday-collection";
import type { Recipe } from "../lib/recipe-types";
import type { RecipeBrowser } from "../lib/use-recipe-browser";
import { CatalogSetup } from "./CatalogSetup";

interface RecipesViewProps {
  browser: RecipeBrowser;
  catalogState: "loading" | "ready" | "error";
  loadPlanningCatalog: () => Promise<void>;
  showExclusions: boolean;
  dinnerContext: ReactNode;
  askChef: () => void;
  renderCard: (recipe: Recipe) => ReactNode;
}

const collections = [
  ["all", "All recipes"], ["everyday", "Everyday dinners"], ["favorites", "Favorites"], ["recent", "Cook again"],
] as const;

export function RecipesView({
  browser, catalogState, loadPlanningCatalog, showExclusions, dinnerContext, askChef, renderCard,
}: RecipesViewProps) {
  const { collection, query, coreDinnersOnly, timeLimit, reviewedDinnerCount, collectionCount, results, limit } = browser;
  const activeFilters = [
    coreDinnersOnly && "Reviewed dinners",
    timeLimit !== null && `Up to ${timeLimit} min`,
    browser.pantryFilterActive && "Pantry covers all amounts",
  ].filter(Boolean).join(", ");
  const missingEveryday = collection === "everyday" && browser.missingEverydayCount === EVERYDAY_RECIPES.length;

  return (
    <section className="recipe-section catalog-browser" aria-label="Recipe collection">
      <div className="recipe-collections" role="group" aria-label="Recipe collections">
        {collections.map(([value, label]) => (
          <button key={value} className="secondary-button" aria-pressed={collection === value} onClick={() => browser.selectCollection(value)}>{label}</button>
        ))}
      </div>
      <div className="catalog-search panel">
        <label htmlFor="recipe-search">Search recipes</label>
        <div className="catalog-search-row">
          <input id="recipe-search" type="search" placeholder="Recipe name or ingredient…" value={query} onChange={event => browser.changeQuery(event.target.value)} />
          <button className="secondary-button" disabled={!query} onClick={() => browser.changeQuery("")}>Clear search</button>
        </div>
        <details className="catalog-filter-options">
          <summary><span>Filters</span>{activeFilters && <small>{activeFilters}</small>}</summary>
          <div className="catalog-filters">
            {browser.familiarCollection && <div><label><input type="checkbox" checked={browser.pantryCoveredOnly} onChange={event => browser.changePantryCoveredOnly(event.target.checked)} />Pantry covers all amounts</label></div>}
            <div><label><input type="checkbox" aria-describedby="reviewed-dinners-help" checked={coreDinnersOnly} onChange={event => browser.changeReviewedOnly(event.target.checked)} />Reviewed dinners</label>
              {catalogState === "ready" && <p id="reviewed-dinners-help" className="quantity-note">{reviewedDinnerCount} reviewed {reviewedDinnerCount === 1 ? "dinner matches" : "dinners match"} these filters. Main dishes may still need amount or diet review.</p>}
            </div>
            <div><label>Maximum total minutes<input type="number" min="1" max="1440" placeholder="Any" value={browser.maxMinutes} aria-describedby="verified-times-help" onChange={event => browser.changeMaxMinutes(event.target.value)} /></label>
              {catalogState === "ready" && <p id="verified-times-help" className="quantity-note">{browser.verifiedTimeCount} of {browser.countBeforeTimeLimit} matching recipes have verified total cooking times.</p>}
              {timeLimit !== null && <>
                <p className="quantity-note">Time filtering includes source-backed total times only. Recipes with unknown times are hidden.</p>
                <button className="text-button" onClick={() => browser.changeMaxMinutes("")}>Clear time limit</button>
              </>}
            </div>
          </div>
        </details>
      </div>
      {collection === "everyday" && <p className="quantity-note">Eight familiar dinners with preparation from scratch. Original recipes, not kitchen-tested; total times are unmeasured. Save the ones you enjoy to Favorites.</p>}
      {catalogState === "ready" && !browser.catalogEmpty && collection === "everyday" && browser.missingEverydayCount > 0 && <CatalogSetup expand loaded={loadPlanningCatalog} />}
      {collection === "recent" && <p className="quantity-note">Pick a dinner you’ve cooked before. Current recipe quantities and your selected portions apply.</p>}
      {collection === "favorites" && <p className="quantity-note">Your saved favorites. Saved exclusions still apply; unavailable recipes are hidden.</p>}
      <div className="catalog-plan-controls">{dinnerContext}<button className="text-button" onClick={askChef}>Ask Chef</button></div>
      {catalogState === "loading" && <div className="empty-state" role="status"><strong>Loading your recipe collection…</strong></div>}
      {catalogState === "error" && <div className="empty-state" role="alert">
        <strong>The recipe collection could not load.</strong>
        <p>Your saved dinners are unchanged. Retry to browse the approved catalog.</p>
        <button className="primary-button" onClick={() => void loadPlanningCatalog()}>Retry recipes</button>
      </div>}
      {catalogState === "ready" && <>
        <p className="catalog-count" role="status">{results.length} of {collectionCount} {collectionCount === 1 ? "recipe" : "recipes"}{results.length > limit ? `, showing ${limit}` : ""}</p>
        {showExclusions && <p className="quantity-note">{browser.hiddenCount} recipes hidden by your saved diet, allergy or equipment requirements. Unknown dietary suitability stays visible with a label. Always check source ingredients and labels; recipes are not allergy-certified.</p>}
        {browser.catalogEmpty && <CatalogSetup loaded={loadPlanningCatalog} />}
        {!browser.catalogEmpty && !missingEveryday && results.length === 0 && (
          <div className="empty-state">
            <strong>{browser.emptyTitle}</strong>
            <p>{browser.emptyMessage}</p>
            {browser.pantryHidesMatches && <button className="secondary-button" onClick={() => browser.changePantryCoveredOnly(false)}>Clear pantry filter</button>}
          </div>
        )}
        {results.length > 0 && <div className="recipe-grid">{results.slice(0, limit).map(renderCard)}</div>}
        {results.length > limit && <div className="catalog-more"><button className="secondary-button" onClick={browser.showMore}>Show more</button></div>}
      </>}
    </section>
  );
}
