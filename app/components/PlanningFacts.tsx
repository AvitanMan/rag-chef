import type { ChefApiResponse } from "../lib/chef-schema";
import { ingredientMeasureText } from "../lib/quantities";

export function PlanningFacts({ result }: { result: Pick<ChefApiResponse, "planningFacts" | "resolvedContext"> }) {
  const context = result.resolvedContext;
  return <section className="planning-facts" aria-label="Your dinner amounts">
    <h4>Your dinner amounts</h4>
    <p className="quantity-note">{context?.servings ? `${context.servings} servings` : `${context?.batches ?? 1} recipe batches`} · {context?.mealId ? "Calculated from your saved dinner" : "Planning preview for a new dinner"}</p>
    {Boolean(result.planningFacts?.length) && <ul className="ingredient-list">{result.planningFacts!.map(fact => <li key={`${fact.recipeId}-${fact.ingredientIndex}`}>
      <strong>{fact.name}</strong><span>{fact.needsChickpeaChoice ? `Choose ${fact.measure}` : fact.needsReview ? "Amount needs review" : ingredientMeasureText(fact)}<small>{fact.basis === "saved_override" ? "Saved amount override" : fact.basis === "personal_scaled" ? "Personal amount scaled for this dinner" : "Scaled from original recipe"}{fact.needsReview && !fact.needsChickpeaChoice && fact.measure ? ` · Saved wording: ${fact.measure}` : ""}</small></span>
    </li>)}</ul>}
    <p className="quantity-note">Original source quantities and directions stay unchanged. Read the source excerpts separately below.</p>
  </section>;
}
