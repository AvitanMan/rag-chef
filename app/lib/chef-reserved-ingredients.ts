import type { ChefRequest } from "./chef-schema";
import type { AdditionAnswer } from "./chef-step-additions";
import { parseMeasure, unitAmountPattern } from "./measures";
import type { Recipe } from "./recipe-types";
import { cookingStepText, methodDirections, type SourceDirection } from "./recipe-instructions";

type Portion = { amount: string; name: string };
const measured = new RegExp(`^(${unitAmountPattern})\\s+(?:of )?(?:the )?(?:reserved )?([a-z][a-z-]*(?: [a-z][a-z-]*){0,4})$`, "i");
const saveQuestion = /^how much(?: (.+?))? (?:(?:should|do|can) (?:i|we) |to )(?:save|reserve|set aside|keep)(?: for (?:later|the sauce))?$/i;
const reference = /^how much of (?:that|it|this)(?: (?:go(?:es)? in|(?:do|should) (?:i|we) (?:add|use|pour in))(?: now| here| in this step)?)?$/i;
const subject = (text: string) => text.toLowerCase().trim().replace(/^(?:of )?(?:the )?(?:reserved )?/, "");

// Read complete affirmative clauses. An unparsed second item could make "it"
// ambiguous, so keep the list only if every object has its own measurement.
function portions(step: SourceDirection, reserve: boolean): Portion[] {
  const text = cookingStepText(step.text).replace(/\s+/g, " ").replace(/[.!]$/, "");
  if (/\b(?:if|unless|or|not|never|without|instead|except|until|as needed|optional|about|up to)\b/i.test(text)) return [];
  const action = reserve
    ? /^(?:before draining,? )?(?:reserve|save|set aside) (.+?)(?: before draining(?: the pasta)?| for (?:later|the sauce)|,? then drain(?: the pasta)?)?$/i
    : /^(?:add|(?:stir|pour|mix|whisk|fold)(?: in)?) (.+?)(?: (?:to|into) (?:the )?(?:sauce|pan|pot|mixture|pasta))?$/i;
  const result: Portion[] = [];
  for (const sentence of text.split(/[.!;] /)) {
    const objects = action.exec(sentence);
    if (!objects) return [];
    for (const item of objects[1].split(/,? and |, /i)) {
      const match = measured.exec(item);
      if (!match || !parseMeasure(match[1])?.quantity || /\b(?:for|with|before|after|to|into|of|then|and|in)\b/i.test(match[2])) return [];
      const name = match[2].toLowerCase();
      if (result.some(row => row.name === name) || (reserve && /^(?:it|that|this)$/.test(name))) return [];
      result.push({ amount: match[1], name });
    }
  }
  return result;
}

function matches(name: string, topic: string) {
  return name === topic || name.endsWith(" " + topic);
}

// Two questions about separate liquids can leave both in play. Stop at
// the first unrelated turn and never take an amount from a prior answer.
function recentTopics(history: ChefRequest["history"]) {
  const names: string[] = [];
  for (const turn of [...(history ?? [])].reverse()) {
    if (turn.role !== "user") continue;
    const topic = saveQuestion.exec(turn.content.trim().replace(/[?.!]+$/, ""))?.[1];
    if (!topic) break;
    names.push(...topic.split(/ and /i).map(subject));
  }
  return names;
}

/** A question can identify a food. Only the current method supplies quantities. */
export function reservedIngredientAnswer(
  recipe: Recipe, step: SourceDirection, request: string, history: ChefRequest["history"], priorIngredient?: string,
): AdditionAnswer | undefined {
  const save = saveQuestion.exec(request);
  const followUp = reference.test(request);
  const last = history?.at(-1), prior = history?.at(-2);
  const priorQuery = prior?.role === "user" ? prior.content.trim().replace(/[?.!]+$/, "") : "";
  const resolving = last?.role === "assistant" && reference.test(priorQuery);
  if (!save && !followUp && !resolving) return;

  const method = methodDirections(recipe, step);
  if (!method.length) return;
  const evidenceIds = [step.evidenceId];
  const reply = (answer: string, answerStatus: AdditionAnswer["answerStatus"] = "answered"): AdditionAnswer =>
    ({ answer, answerStatus, evidenceIds, planningFacts: [] });
  if (save) {
    const saved = portions(step, true);
    if (!saved.length) return;
    const names = save[1]?.split(/ and /i).map(subject);
    const targets = names ? saved.filter(row => names.some(name => matches(row.name, name))) : saved;
    if (names && names.some(name => !targets.some(row => matches(row.name, name)))) return;
    return reply("Reserve " + targets.map(row => `${row.amount} of ${row.name}`).join(" and ") + ".");
  }

  // Only adjacent reservation directions belong to this addition. Never
  // search across an intervening action or into another method.
  const reserved: Array<Portion & { source: SourceDirection }> = [];
  for (let i = step.number - 2; i >= 0; i--) {
    const source = method[i];
    const saved = portions(source, true);
    if (!saved.length) break;
    reserved.push(...saved.map(row => ({ ...row, source })));
  }
  if (!reserved.length) {
    return followUp ? reply(`Which ingredient in step ${step.number} do you mean?`, "needs_clarification") : undefined;
  }
  const uncertain = () => followUp
    ? reply("I can’t match a measured addition to a reserved ingredient in this step. Which ingredient do you mean?", "needs_clarification")
    : undefined;
  const linked: Array<Portion & { source: SourceDirection; now: string }> = [];
  for (const addition of portions(step, false)) {
    // A conversational topic cannot disambiguate a pronoun in the source itself.
    const options = /^(?:it|that|this)$/.test(addition.name)
      ? reserved : reserved.filter(row => matches(row.name, addition.name));
    if (options.length > 1) return uncertain();
    if (!options.length) continue;
    if (linked.some(row => row.name === options[0].name)) return uncertain();
    linked.push({ ...options[0], now: addition.amount });
  }
  if (!linked.length) return uncertain();
  const clarify = `Which do you mean, ${linked.map(row => row.name).join(" or ")}?`;
  let candidates = linked;
  if (!followUp) {
    if (!resolving || linked.length < 2 || last.content !== clarify) return;
    candidates = linked.filter(row => matches(row.name, subject(request)));
    if (!candidates.length) return;
  } else {
    const topics = recentTopics(history);
    // A question about the dinner total can name a different liquid from the only addition.
    if (!topics.length && priorIngredient && !/^(?:that|this|it)$/.test(subject(priorIngredient))) {
      topics.push(...priorIngredient.split(/ and /i).map(subject));
    }
    if (topics.length) candidates = linked.filter(row => topics.some(name => matches(row.name, name)));
    if (!candidates.length) return uncertain();
  }
  if (candidates.length !== 1) return reply(clarify, "needs_clarification");
  const chosen = candidates[0];
  evidenceIds.push(chosen.source.evidenceId);
  return reply(`Add ${chosen.now} of the reserved ${chosen.name} now. Step ${chosen.source.number} says to set aside ${chosen.amount} in total.`);
}
