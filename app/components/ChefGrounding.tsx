import type { ChefApiResponse } from "../lib/chef-schema";
import type { Recipe } from "../lib/recipe-types";
import { chefEvidenceRecipe, recipeEvidence } from "../lib/chef-context";

type GroundingResult = Pick<ChefApiResponse, "recipes" | "citations" | "sourceFacts" | "generation" | "chefChanges" | "cookingTip">
  & { answerKind?: ChefApiResponse["answerKind"]; verification?: ChefApiResponse["verification"]; evidenceRetrieval?: ChefApiResponse["evidenceRetrieval"]; retrieval?: Partial<ChefApiResponse["retrieval"]>; requestQuery?: string; selectedEvidenceByRecipeId?: ChefApiResponse["selectedEvidenceByRecipeId"]; resolvedContext?: ChefApiResponse["resolvedContext"]; answerStatus?: ChefApiResponse["answerStatus"] };

/** Excerpts are copied only from the canonical source returned with this answer. */
export function recipeEvidenceExcerpt(result: GroundingResult, recipe: Recipe): string {
  const context = result.resolvedContext?.recipeId === recipe.id ? result.resolvedContext : undefined;
  if (context?.methodStep && (!context.methodStep.evidenceId || result.answerStatus === "needs_clarification")) return "";
  const facts = result.sourceFacts.filter(fact => fact.recipeId === recipe.id);
  const cited = (facts.find(fact => fact.evidenceId && fact.evidenceId === context?.methodStep?.evidenceId) ?? facts[0])?.fact;
  if (cited) return cited;
  if (result.answerStatus === "unsupported") return "";
  const selected = result.selectedEvidenceByRecipeId?.[recipe.id] ?? [];
  const preferred = context?.methodStep?.evidenceId ?? context?.stepEvidenceId
    ?? selected.find((id) => id.startsWith("S")) ?? selected[0] ?? "I1";
  return recipeEvidence(chefEvidenceRecipe(recipe)).find(item => item.evidenceId === preferred)?.text ?? "";
}

/** Display completed retrieval and canonical source text, never simulated progress. */
export function ChefGrounding({ result, openRecipe }: { result: GroundingResult; openRecipe: (recipe: Recipe) => void }) {
  const retrieval = result.retrieval;
  const hasMatches = result.recipes.length > 0;
  const selectionOnly = result.generation === "ai" && result.verification?.status === "not_required" && result.answerStatus === "answered" && !result.answerKind;
  const semantic = retrieval?.method === "precomputed_embeddings" && retrieval.ranked?.some((item) => typeof item.semanticScore === "number" && Number.isFinite(item.semanticScore));
  const method = result.resolvedContext?.recipeId ? "Selected recipe · Source lookup" : semantic ? "Meaning, keywords and pantry" : retrieval?.method === "lexical_pantry" || retrieval?.method === "precomputed_embeddings"
    ? "Keywords and pantry" : retrieval?.method === "catalog_order" ? "Catalog browsing" : "Catalog checked";
  const cookingReference = (result.resolvedContext?.purpose === "cooking" || result.answerKind === "recipe_guidance") && result.generation === "catalog_fallback" && hasMatches;
  const cookingSourceLabel = result.answerKind === "recipe_guidance" ? "Recipe guidance" : result.cookingTip ? "Recipe and AI cooking tip" : "Cooking reference";
  const citations = [...result.citations, ...result.recipes.filter((recipe) => recipe.id === result.resolvedContext?.recipeId && !result.citations.some((citation) => citation.recipeId === recipe.id))
    .map((recipe) => ({ recipeId: recipe.id, title: recipe.title, sourceName: recipe.source.name, sourceUrl: recipe.sourceUrl }))];
  const sources = citations.flatMap((citation) => {
    const recipe = result.recipes.find((item) => item.id === citation.recipeId);
    return recipe ? [{ citation, recipe, facts: result.sourceFacts.filter((fact) => fact.recipeId === recipe.id) }] : [];
  });
  return <section className="chef-grounding" aria-label="How Chef found this">
    <details className="grounding-disclosure"><summary>How Chef found this <span>{sources.length} {sources.length === 1 ? "source" : "sources"} · {result.answerKind === "planning_quantities" ? "Dinner calculation" : result.answerStatus === "unverified" ? "Answer withheld" : result.verification?.status === "checked" ? "Evidence checked" : selectionOnly ? "Recipe selection" : cookingReference ? cookingSourceLabel : result.generation === "catalog_fallback" ? "Catalog results" : "Source evidence"}</span></summary>
    <div className="grounding-expanded"><div className="section-heading compact"><h3>Search and source evidence</h3><span className="grounding-label">RAG · Recipes first</span></div>
    {result.requestQuery && <p className="grounding-request" title={result.requestQuery}>For your request: {result.requestQuery.length > 160 ? `${result.requestQuery.slice(0, 160)}…` : result.requestQuery}</p>}
    <ol className="grounding-steps">
      <li><span aria-hidden="true">1</span><div><strong>{result.resolvedContext?.recipeId ? "Use the selected source" : "Search real recipes"}</strong><p>{result.resolvedContext?.recipeId ? "Pinned recipe verified in approved collection" : retrieval?.catalogCount !== undefined ? `${retrieval.catalogCount} approved recipes checked` : "Approved recipe collection"}</p><small>{method}</small></div></li>
      <li><span aria-hidden="true">2</span><div><strong>Match your kitchen</strong><p>{result.recipes.length} source {result.recipes.length === 1 ? "recipe retrieved" : "recipes retrieved"}</p><small>{retrieval?.constraintExcludedCount ? `${retrieval.constraintExcludedCount} excluded by your requirements` : "Requirements applied before ranking"}</small></div></li>
      <li><span aria-hidden="true">3</span><div><strong>{result.answerKind === "planning_quantities" ? "Calculate dinner amounts" : result.answerStatus === "unverified" ? "Check original evidence" : result.answerStatus === "needs_clarification" ? "Clarify the question" : result.answerStatus === "unsupported" && hasMatches ? "Stay within the source" : selectionOnly ? "Select recipes with sources" : result.generation === "ai" ? "Answer with sources" : cookingReference ? "Use the recipe direction" : hasMatches ? "Use catalog results" : "Stop without guessing"}</strong><p>{result.answerKind === "planning_quantities" ? "Saved portions and overrides · No AI calculation" : result.answerStatus === "unverified" ? "AI answer withheld · Original source available" : result.answerStatus === "needs_clarification" ? "Select a recipe or clarify the question" : result.answerKind === "recipe_guidance" && result.cookingTip ? "Recipe facts and a separately labeled general cooking tip" : result.cookingTip ? "Recipe facts and a separately labeled AI cooking tip" : result.answerStatus === "unsupported" && hasMatches ? "Source material available · Question unsupported" : selectionOnly ? "AI selected recipes · Original source excerpts" : result.generation === "ai" ? "AI answer from retrieved recipes" : cookingReference ? "Recipe direction from the approved source" : hasMatches ? "Catalog fallback · No AI answer used" : "No supported match · No AI answer used"}</p><small>{result.chefChanges.length ? "Proposed changes are labeled separately" : "Original recipes stay unchanged"}</small></div></li>
    </ol>
    {result.verification?.status === "checked" && <p className="quantity-note">Answer evidence checked · Recipe claims were reviewed against the supplied evidence.</p>}
    {result.verification?.status === "rejected" && <p className="quantity-note">The evidence check found unsupported claims. Read the original source or retry.</p>}
    {result.verification?.status === "unavailable" && <p className="quantity-note">The evidence check was unavailable. Original sources remain available; you can retry.</p>}
    {sources.length > 0 && <div className="grounding-sources">
      <h4>Recipe evidence <span>({sources.length} {sources.length === 1 ? "source" : "sources"})</span></h4>
      <p className="quantity-note">{result.answerStatus === "unverified" ? "The AI answer could not be verified. Read the original recipe evidence below." : result.answerStatus === "unsupported" ? "The recipe record is available, but it does not establish the requested answer." : "Read the original recipe behind a suggestion. Proposed changes are separate from these excerpts."}</p>
      <div className="grounding-source-grid">{sources.map(({ citation, recipe, facts }) => {
        const evidenceSelection = result.evidenceRetrieval?.[recipe.id];
        const excerpt = recipeEvidenceExcerpt(result, recipe);
        const additional = facts.filter(fact => fact.fact !== excerpt);
        return <article className="grounding-source" key={recipe.id}>
          <button className="text-button evidence-recipe" aria-label={`Open evidence for ${recipe.title}`} onClick={() => openRecipe(recipe)}>{recipe.title} <span aria-hidden="true">↗</span></button>
          {evidenceSelection && <small>{result.answerKind === "planning_quantities" ? "Original ingredient evidence" : evidenceSelection.method === "semantic_steps" ? "Recipe excerpts matched by meaning and wording" : evidenceSelection.method === "lexical_steps" ? "Recipe excerpts matched by wording" : "Complete recipe evidence"}{!evidenceSelection.complete ? " · Selected excerpts; open the full source for context" : ""}</small>}
          {excerpt && <><small className="evidence-kind">{facts.length ? "Cited recipe excerpt" : "Retrieved recipe excerpt"}</small><blockquote>{excerpt}</blockquote></>}
          {excerpt && additional.length > 0 && <details><summary>More excerpts ({additional.length})</summary>{additional.map((fact, index) => <blockquote key={`${fact.evidenceId}-${index}`}>{fact.fact}</blockquote>)}</details>}
          <a href={citation.sourceUrl} target={citation.sourceUrl.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{citation.sourceName} · Original source <span aria-hidden="true">↗</span></a>
        </article>;
      })}</div>
    </div>}
    </div></details>
  </section>;
}
