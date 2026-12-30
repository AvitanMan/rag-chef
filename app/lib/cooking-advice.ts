import { chefEvidenceRecipe } from "./chef-context";
import type { ChefResponse } from "./chef-request";
import type { ChefDinnerContext } from "./chef-schema";
import type { CookingSession } from "./cooking-session";

/** Display data only. It never becomes part of a saved session or model history. */
export type EarlierAdvice = {
  step: number;
  question: string;
  reply: Pick<ChefResponse, "answer" | "answerStatus" | "answerKind" | "sourceFacts" | "citations"
    | "cookingInstruction" | "cookingTechniques" | "planningFacts" | "resolvedContext">;
};

export function verifiedStepAdvice(session: CookingSession, question: string, request: ChefDinnerContext, reply: ChefResponse): EarlierAdvice | undefined {
  const { step, recipe } = session;
  const { answer, answerStatus, answerKind, cookingInstruction, cookingTechniques, planningFacts, resolvedContext } = reply;
  const verified = reply.verification?.status === "checked" ||
    (reply.generation === "catalog_fallback" && reply.verification?.status === "not_required");
  if (!verified || answerStatus !== "answered" || !answer.trim()) return;

  // A question asked during step 2 can explicitly target another step.
  // Method-local numbers can also differ from the recipe's source IDs.
  const id = request.stepEvidenceId;
  if (!id || request.methodStep?.number !== step + 1 || request.methodStep.evidenceId !== id
    || resolvedContext?.purpose !== "cooking" || resolvedContext.stepEvidenceId !== id
    || resolvedContext.methodStep?.number !== step + 1 || resolvedContext.methodStep.evidenceId !== id
    || resolvedContext.recipeId !== recipe.id || resolvedContext.recipeHash !== request.recipeHash
    || resolvedContext.mealId !== session.plannedMeal?.id || resolvedContext.mealDate !== session.plannedMeal?.date
    || resolvedContext.mealHash !== request.mealHash) return;

  const text = chefEvidenceRecipe(recipe).instructions[Number(id.slice(1)) - 1];
  const fact = reply.sourceFacts.find(item => item.recipeId === recipe.id && item.evidenceId === id && item.fact === text);
  const citation = reply.citations.find(item => item.recipeId === recipe.id && item.sourceUrl === (recipe.sourceUrl || recipe.source.url));
  if (!text || !fact || !citation) return;

  // The cited answer can also depend on another line, such as stock set aside earlier.
  const sourceFacts = [fact, ...reply.sourceFacts.filter(item => item !== fact && item.recipeId === recipe.id)];
  // Optional tips arrive separately and are not part of the cited instruction.
  return { step, question, reply: { answer, answerStatus, answerKind, cookingInstruction, cookingTechniques, planningFacts,
    resolvedContext, sourceFacts, citations: [citation] } };
}
