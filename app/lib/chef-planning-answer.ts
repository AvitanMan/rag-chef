import type { PlannedMeal } from "./kitchen-types";
import type { ChefPlanningFact } from "./chef-schema";
import type { Recipe } from "./recipe-types";
import { mealAmountBasis, canonicalIngredient, chickpeaBatchForm, chickpeaFormMeasure, chickpeaFormOptions, chickpeaOptionText, dinnerChickpeaReviews, grainCategory, ingredientMeasureText, isGarlicCloveName, normalizePlanningIngredient, parseMeasure, pastaRequirementKeys, pastaShapeChoice, resolvedMealIngredients, type ResolvedMealIngredient } from "./quantities";

/** Quantity-only requests: source wording and cooking advice keep their own path. */
export function isPlanningQuantityQuestion(query: string): boolean {
  // The shortcut answers the whole request. A second question or instruction
  // needs source evidence even when the first clause asks about an amount.
  const question = query.trim().replace(/[?.!]+$/, "");
  // "Now how much for this dinner?" still asks for a total. Keep "add now"
  // and other step references inside the question so they retain their scope.
  const dinnerScope = /\b(?:for|in)\s+(?:(?:this|the|my|our)\s+)?(?:(?:whole|entire)\s+)?(?:(?:saved|planned)\s+)?(?:dinner|meal|recipe|batch)(?:\s+(?:now|here))?(?=\s*(?:,?\s*please)?$)/i;
  const request = dinnerScope.test(question)
    ? question.replace(dinnerScope, "for dinner").replace(/^now,?\s+(?=how (?:much|many)\b)/i, "") : question;
  const extraRequest = /[?!;]|[.:]\s+\S|(?:\b(?:and|or|also|but|then|plus)\s+|,\s*)(?:how|why|what|when|where|whether|should|can|could|would|will|do|does|is|are|must|explain|describe|show|tell)\b/i.test(request);
  const quantityTail = request.match(/\b(?:(?:do|will|would|should|must)\s+(?:i|we|you)\s+(?:need|use|require)|(?:does|will|would)\s+(?:this|the|my|our)\s+(?:dinner|meal|recipe)\s+(?:need|use|require)|(?:is|are)\s+(?:needed|required|planned|saved))\b([\s\S]*)$/i)?.[1];
  // Only a dinner scope or polite closing may follow the quantity request.
  // Otherwise the ingredient parser would stop early and drop the rest.
  const unexpectedTail = quantityTail !== undefined && !/^\s*(?:for dinner|(?:for\s+)?(?:tonight|today|tomorrow))?\s*(?:,?\s*please)?\s*$/i.test(quantityTail);
  return /\bhow (?:much|many)\b|\b(?:ingredient amounts?|quantities)\b|\bwhat (?:are )?(?:the )?amounts?\b/i.test(query)
    && !extraRequest
    && !unexpectedTail
    && !/\b(?:steps?|directions?|instructions?|now|here)\b/i.test(request)
    && !/\b(?:cook|prepare|drain|stir|rinse|mix|whisk|chop|slice|dice|grate|serve|store|reheat)\b/i.test(query)
    && !/\b(?:original|source|servings?|yield|minutes?|seconds?|hours?|time|temperature|degrees?|calories?|kcal|protein|carbs?|fat|sodium|nutrition|why|when|bake|boil|fry|warm|heat|method|technique|substitut\w*|swap\w*|instead)\b|\b(?:can|should|could) i\b/i.test(query);
}

function garlicQuestionDimension(wording: string): string | undefined {
  if (!/\bgarlic\b/i.test(wording)) return;
  const measured = wording.match(/^([a-z]+)\s+(?:of\s+)?(.+)$/i);
  if (measured && canonicalIngredient(measured[2]) === "garlic") {
    const unit = parseMeasure("1 " + measured[1]);
    if (unit && ["count:clove", "mass", "volume"].includes(unit.dimension)) return unit.dimension;
  }
  if (isGarlicCloveName(wording)) return "count:clove";
}

/** A bulb is relevant to a clove-count question even though it gives no yield. */
function isGarlicBulb(name: string): boolean {
  return /^(?:(?:bulbs?|heads?) (?:of )?garlic|garlic (?:bulbs?|heads?))(?:, (?:minced|chopped|crushed))?$/i.test(name);
}

function requestedIngredients(query: string): string[] {
  const subject = query.match(/\bhow (?:much|many)\s+(.+?)(?=\s+(?:do|will|would|should|must)\s+(?:i|we|you)\b|\s+(?:does|will|would)\s+(?:this|the|my|our)\s+(?:dinner|meal|recipe)\b|\s+(?:is|are)\s+(?:needed|required|planned|saved|in|for)\b|[?.!]|$)/i)?.[1]
    ?? query.match(/\b(?:amounts?|quantities)\s+(?:of|for)\s+(.+?)(?=[?.!]|$)/i)?.[1];
  if (!subject) return [];
  const clean = (part: string) => {
    const name = part.trim().replace(/^(?:(?:of|the|a|an|some)\s+)+/i, "").replace(/\s+for\s+.+$/i, "").trim();
    if (garlicQuestionDimension(name)) return name;
    return name.replace(/^(?:grams?|g|millilitres?|milliliters?|ml|cups?|tablespoons?|teaspoons?)\s+(?:of\s+)?/i, "")
      .replace(/^(?:the\s+)?/i, "");
  };
  const fullName = clean(subject);
  if (pastaShapeChoice(fullName)) return [fullName];
  return subject.replace(/,\s*(cooked|uncooked|raw|dry|dried)\b/gi, " $1").split(/,|\band\b/i).map(clean).filter(Boolean);
}

type IngredientReferences = [identity: string, ...aliases: string[]];

// Keep the specific product first when adding Chef's references for a category.
function ingredientReferences(name: string): IngredientReferences {
  const identity = canonicalIngredient(name);
  const choice = pastaShapeChoice(name);
  const state = identity.startsWith("cooked ") ? "cooked " : "";
  const aliases = [...pastaRequirementKeys(identity), ...(choice?.shapes.map(shape => state + shape) ?? [])];
  if (isGarlicBulb(name)) aliases.push("garlic");
  const grain = grainCategory(identity.slice(state.length));
  if (grain && state + grain !== identity) aliases.push(state + grain);
  return [identity, ...new Set(aliases)];
}

function sameReferences(a: IngredientReferences, b: IngredientReferences): boolean {
  return a[0] === b[0] && a.length === b.length && a.every(name => b.includes(name));
}

// A direction saying “add the rice” or “add the macaroni” can refer to a cooked ingredient.
function cookingNameMatches(references: string[], subject: string): boolean {
  if (references.includes(subject)) return true;
  return references.includes(`cooked ${subject}`)
    && (Boolean(grainCategory(subject)) || subject === "pasta" || pastaRequirementKeys(subject).length > 0);
}

function quantityNameMatches(references: IngredientReferences, subject: string, wording: string): boolean {
  // "How much rice?" can refer to cooked stock. An explicit "dry rice" question cannot.
  return references.includes(subject) || (wording.trim().toLowerCase() === subject
    && Boolean(grainCategory(subject)) && references.includes(`cooked ${subject}`));
}

function planningFact(meal: PlannedMeal, ingredient: ResolvedMealIngredient, index: number): ChefPlanningFact {
  return { recipeId: meal.recipeId, ingredientIndex: index, sourceEvidenceId: `I${index + 1}`, ...ingredient, basis: mealAmountBasis(meal, index) };
}

export function planningQuantityAnswer(meal: PlannedMeal, query: string) {
  const amounts = resolvedMealIngredients(meal);
  const chickpeas = new Map(dinnerChickpeaReviews(meal).map(review => [review.ingredientIndex, review]));
  const names = amounts.map(row => ingredientReferences(row.name));
  const all = /\b(?:all|every|each)\b.*\b(?:ingredients?|amounts?|quantities)\b|\b(?:amounts?|quantities)\b.*\b(?:all|everything)\b|^what (?:are )?(?:the )?ingredient amounts?[? .]*$/i.test(query.trim());
  const garlicDimensions = new Set<string>();
  const matches = all ? [] : requestedIngredients(query).map(part => {
    const subject = canonicalIngredient(part);
    const garlicDimension = garlicQuestionDimension(part);
    if (garlicDimension) garlicDimensions.add(garlicDimension);
    const requestedForm = chickpeaBatchForm(part);
    const choice = pastaShapeChoice(part) && ingredientReferences(part);
    return names.flatMap((references, index) => {
      if (garlicDimension) return references.includes("garlic") ? [index] : [];
      const chickpea = chickpeas.get(index);
      if (chickpea) {
        const matchesForm = requestedForm === "unidentified" || (requestedForm && chickpeaFormMeasure(chickpea, requestedForm)
          && (!chickpea.form || requestedForm === chickpea.form));
        return matchesForm ? [index] : [];
      }
      const found = choice ? sameReferences(references, choice) : quantityNameMatches(references, subject, part);
      return found ? [index] : [];
    });
  });
  const selected = all ? amounts.map((_, index) => index) : new Set(matches.flat());
  const unmatched = matches.some(indices => indices.length === 0);
  const ambiguous = matches.some(indices => indices.length > 1);
  const planningFacts = [...selected].sort((a, b) => a - b).map(index => planningFact(meal, amounts[index], index));
  const askedUnit = query.match(/\bhow (?:much|many)\s+(grams?|g|millilitres?|milliliters?|ml|cups?|tablespoons?|teaspoons?)\b/i)?.[1];
  const fact = planningFacts.length === 1 ? planningFacts[0] : undefined;
  const choice = fact && chickpeas.get(fact.ingredientIndex);
  const requestedDimension = askedUnit && parseMeasure(`1 ${askedUnit}`)?.dimension;
  const missingConversion = requestedDimension && choice?.cannedMeasure && choice.form && fact && !fact.needsReview
    && parseMeasure(fact.measure)?.dimension !== requestedDimension;
  const garlicUnitMismatch = garlicDimensions.size > 0 && planningFacts.some(row => names[row.ingredientIndex].includes("garlic")
    && !row.needsReview && (garlicDimensions.size > 1 || !garlicDimensions.has(parseMeasure(row.measure)?.dimension ?? "")));
  const clarify = !planningFacts.length || unmatched || ambiguous || missingConversion || garlicUnitMismatch || planningFacts.some(row => row.needsReview);
  const yieldLabel = meal.baseServings ? `${meal.servings} servings` : `${meal.batches} recipe ${meal.batches === 1 ? "batch" : "batches"}`;
  const followUp = ambiguous ? " Several saved entries match; which one do you mean?" : unmatched ? " Which saved ingredient do you mean for the other amount?"
    : garlicUnitMismatch && garlicDimensions.has("count:clove") ? " The clove count for that saved amount is unknown."
    : garlicUnitMismatch ? " The saved garlic amount needs a measured equivalent in the requested unit."
    : missingConversion ? ` The recipe gives no drained ${requestedDimension === "mass" ? "weight" : "volume"} for that saved amount.` : "";
  const descriptions = planningFacts.map(row => {
    const chickpea = chickpeas.get(row.ingredientIndex);
    if (chickpea && !chickpea.form) return chickpea.dryMeasure
      ? `choose ${chickpea.dryMeasure} dry chickpeas or ${chickpea.cookedMeasure} cooked chickpeas`
      : `choose your chickpeas (${chickpeaOptionText(chickpea)})`;
    return `${row.name}: ${row.needsReview ? "amount needs review" : ingredientMeasureText(row)}`;
  });
  return {
    planningFacts, answerStatus: clarify ? "needs_clarification" as const : "answered" as const,
    answer: planningFacts.length
      ? `For your dinner (${yieldLabel}): ${descriptions.join("; ")}.${followUp}`
      : "Which saved ingredient's amount would you like?",
  };
}

// These complete names are known varieties, not arbitrary foods containing a
// word such as "milk" (milk chocolate) or "flour" (flour tortillas).
const INGREDIENT_VARIETIES: Record<string, RegExp> = {
  sugar: /^(?:granulated|white|brown|caster|powdered|icing|confectioners'?|light brown|dark brown) sugar$/,
  salt: /^(?:table|sea|fine sea|coarse sea|kosher) salt$/,
  oil: /^(?:olive|extra virgin olive|vegetable|sunflower|canola|rapeseed|peanut|sesame|coconut) oil$/,
  milk: /^(?:whole|skim|skimmed|semi-skimmed|low-fat|low fat) milk$/,
  butter: /^(?:salted|unsalted|sweet cream|unsalted sweet cream) butter$/,
  flour: /^(?:plain|all-purpose|all purpose|self-raising|self raising|self-rising|self rising|bread|whole wheat) flour$/,
};
const DIFFERENT_FOODS: Record<string, RegExp> = {
  sugar: /^sugar snap peas?$/,
  milk: /^milk chocolate$/,
  flour: /^flour tortillas?$/,
};

function ingredientNameMatches(name: string, requested: string): boolean {
  const identity = canonicalIngredient(name), subject = canonicalIngredient(requested);
  return identity === subject || Boolean(INGREDIENT_VARIETIES[subject]?.test(identity));
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A direction belongs to the source. Saved ingredient totals may cover several
 * directions, so never scale an amount embedded in the imperative itself. */
export function savedTotalsForDirection(meal: PlannedMeal, recipe: Recipe, text: string): ChefPlanningFact[] {
  const quantities = text.replace(/\b\d+(?:(?:[./]|\s*[-–]\s*|\s+to\s+)\d+)*\s*(?:minutes?|seconds?|hours?|mins?|secs?|hrs?|degrees?\b|°\s*[CF]\b)/gi, "");
  if (!/[\d¼½¾⅐-⅞]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|remaining|divided)\b/i.test(quantities)) return [];
  return resolvedMealIngredients(meal).map((row, i) => planningFact(meal, row, i)).filter(fact => {
    const original = recipe.ingredients[fact.ingredientIndex];
    if (!original) return false;
    const line = normalizePlanningIngredient(original);
    const names = ingredientReferences(line.name);
    if (!sameReferences(names, ingredientReferences(fact.name))) return false;
    const source = parseMeasure(line.measure), saved = parseMeasure(fact.measure);
    if (line.measure === fact.measure || source && saved && source.unit === saved.unit && source.quantity === saved.quantity) return false;
    return [line.name.split(/[,()]/u)[0].trim(), ...names].some(name =>
      name && new RegExp(`\\b${escapePattern(name)}\\b(?=$|[.,;:!?)]|\\s+(?:and|or|into|to|until|in|for|over|from|with|before|after|then|[a-z]+ly)\\b)`, "i").test(quantities));
  });
}

function sourceMaySpecifyAmount(recipe: Recipe, requested: string): boolean {
  const mention = new RegExp(`\\b${escapePattern(requested)}\\b`, "i");
  const possibleAmount = /[\d¼½¾⅐-⅞]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|pinch|dash|handful|spoonful|to taste|as needed)\b/i;
  return [...recipe.instructions, ...(recipe.sourceNotes ?? [])].some(text => mention.test(text) && possibleAmount.test(text));
}

function ingredientListContains(list: string, requested: string): boolean {
  return list.split(/,|\band\b/i).some(part => {
    const name = part.trim().replace(/^(?:the\s+)?(?:remaining\s+)?/i, "");
    return ingredientNameMatches(normalizePlanningIngredient({ name, measure: "" }).name, requested);
  });
}

/** Only direct ingredient additions qualify; heating milk or adding to milk does not. */
function addsIngredient(text: string, requested: string): boolean {
  return text.split(/[.!?;]\s*/).some(sentence => {
    const addition = sentence.trim().match(/^(?:when the oil is hot,\s*)?(?:add|combine|mix in|stir in|pour(?: in)?|fold in)\s+(.+?)(?=\s+(?:into|in|to|with|until|over|a little at a time)\b|$)/i)
      ?? sentence.trim().match(/^season by adding\s+(.+?)(?=\s+a little at a time\b|$)/i);
    return Boolean(addition && ingredientListContains(addition[1], requested));
  });
}

function explicitIngredientRole(text: string, requested: string): boolean {
  const sentences = text.split(/(?<=[.!?])\s+|\s*;\s*/).map(value => value.trim().replace(/[.!?]+$/, ""));
  const role = "(?:(?:to|in order to) (?:coat|grease|thicken|sweeten|balance|prevent)|for (?:flavou?r|texture))";
  return sentences.some((sentence, index) => {
    const direct = sentence.match(new RegExp(`^(?:add|use|stir in|mix in)\\s+(.+?)\\s+${role}\\b`, "i"))
      ?? sentence.match(new RegExp(`^(.+?)\\s+(?:is|are)\\s+(?:used|added)\\s+${role}\\b`, "i"));
    if (direct && ingredientNameMatches(direct[1].replace(/^the\s+/i, "").replace(/,\s*$/, ""), requested)) return true;
    // Preserve this explicit taste contrast with its immediately following sugar
    // addition, including its negation. Other adjacent rationales need verification.
    return canonicalIngredient(requested) === "sugar"
      && /^you do not want the sauce to be sweet, just not sour$/i.test(sentence)
      && Boolean(sentences[index + 1] && addsIngredient(sentences[index + 1], requested));
  });
}

/** Quote original amounts and explicit ingredient roles without model arithmetic or inference. */
export function originalIngredientAnswer(recipe: Recipe, query: string, step?: { evidenceId: string; number: number; text: string } | null) {
  // This shortcut answers one request in full. Keep compound questions on the
  // evidence-verified path rather than dropping an earlier action or question.
  const request = query.trim().replace(/[?.!\s]+$/, "");
  const quantity = query.trim().match(/^(?:please\s+)?how (?:much|many)\s+(.+?)\s+does\s+(?:(?:the|this)\s+)?(?:(?:original|source)\s+)?recipe\s+(?:use|need|require|call for)[?.!\s]*$/i)
    ?? query.trim().match(/^(?:please\s+)?how (?:much|many)\s+(.+?)(?:\s+(?:do|should)\s+(?:i|we)\s+(?:use|need|add))?[?.!\s]*$/i);
  const purpose = query.trim().match(/^(?:please\s+)?what (?:is|are)\s+(?:the\s+)?(.+?)\s+used for(?:\s+in\s+(?:this|the)\s+(?:recipe|step))?[?.!\s]*$/i)
    ?? query.trim().match(/^why\s+(?:(?:(?:do|should)\s+(?:i|we)|does\s+(?:the\s+)?(?:source|recipe)\s+(?:tell|instruct)\s+(?:me|us)\s+to)\s+)?(?:add|use)\s+(?:the\s+)?(.+?)[?.!\s]*$/i)
    ?? query.trim().match(/^why\s+(?:is|are)\s+(?:the\s+)?(.+?)\s+(?:added|used)[?.!\s]*$/i);
  const requested = (quantity?.[1] ?? purpose?.[1])?.toLowerCase().trim();
  if (!requested) return undefined;
  const garlicDimension = quantity && garlicQuestionDimension(requested);
  const choice = quantity && pastaShapeChoice(requested) ? ingredientReferences(requested) : null;
  if (!choice && (/[,;?!]|\b(?:and|or|also|then|plus|but)\b/i.test(request) || !/^[a-z][a-z -]*$/.test(requested))) return undefined;
  const subject = canonicalIngredient(requested);
  const matches = recipe.ingredients.map((ingredient, index) => ({ ingredient, index, line: normalizePlanningIngredient(ingredient) }))
    .filter(({ ingredient, line }) => {
      const options = quantity && chickpeaFormOptions([ingredient.measure, ingredient.name].filter(Boolean).join(" "));
      if (options) {
        const form = chickpeaBatchForm(requested);
        return form === "unidentified" || Boolean(form && chickpeaFormMeasure(options, form));
      }
      const references = ingredientReferences(line.name);
      if (garlicDimension) return references.includes("garlic");
      if (choice) return sameReferences(references, choice);
      return ingredientNameMatches(line.name, requested) || (quantity || grainCategory(subject)
        ? quantityNameMatches(references, subject, requested) : cookingNameMatches(references, subject));
    });
  if (quantity && !matches.length && DIFFERENT_FOODS[requested] && !sourceMaySpecifyAmount(recipe, requested)) {
    const mention = new RegExp(`\\b${escapePattern(requested)}\\b`, "i");
    const mentioned = recipe.ingredients.map((ingredient, index) => ({ ingredient, index }))
      .filter(({ ingredient }) => mention.test(ingredient.name));
    if (mentioned.length === 1 && DIFFERENT_FOODS[requested].test(canonicalIngredient(mentioned[0].ingredient.name))) {
      const { ingredient, index } = mentioned[0];
      return {
        answer: `The source ingredient list specifies ${[ingredient.measure, ingredient.name].filter(Boolean).join(" ")}. It does not give a separate amount of ${requested}.`,
        answerStatus: "unsupported" as const, evidenceId: `I${index + 1}`,
      };
    }
  }
  if (matches.length !== 1) return undefined;
  const { ingredient, index, line } = matches[0];
  if (garlicDimension && line.measure) {
    const dimension = parseMeasure(line.measure)?.dimension;
    // Keep a listed range of cloves as written in an original-amount answer.
    const cloveRange = !dimension && /^\s*\d+\s*(?:[–—-]|to)\s*\d+\s*(?:cloves?)?\s*$/i.test(line.measure)
      && (isGarlicCloveName(ingredient.name) || /\bcloves?\b/i.test(line.measure));
    if ((cloveRange ? "count:clove" : dimension) !== garlicDimension) {
      const listed = [ingredient.measure, ingredient.name].filter(Boolean).join(" ");
      const explanation = garlicDimension === "count:clove" ? "Its clove count is unspecified." : "A measured equivalent is needed in the requested unit.";
      return { answer: "The ingredient list gives " + listed + ". " + explanation,
        answerStatus: "unsupported" as const, evidenceId: "I" + (index + 1) };
    }
  }
  if (quantity && !line.measure.trim() && !chickpeaFormOptions(line.name)) {
    // A blank ingredient-list measure does not establish absence everywhere in
    // the source. Let directions or notes with a possible amount be verified.
    if ([requested, ...ingredientReferences(line.name)].some(name => sourceMaySpecifyAmount(recipe, name))) return undefined;
    return { answer: `The source ingredient list does not specify an amount for ${ingredient.name}.`, answerStatus: "unsupported" as const, evidenceId: `I${index + 1}` };
  }
  if (quantity) return {
    answer: `Original recipe ingredient: ${[ingredient.measure, ingredient.name].filter(Boolean).join(" ")}.`,
    answerStatus: "answered" as const, evidenceId: `I${index + 1}`,
  };
  const candidates = step ? [step] : recipe.instructions.map((text, index) => ({ evidenceId: `S${index + 1}`, number: index + 1, text }));
  const explicit = candidates.filter(item => explicitIngredientRole(item.text, requested));
  if (explicit.length === 1) {
    const source = explicit[0];
    return { answer: `Source step ${source.number}: ${source.text}`, answerStatus: "answered" as const, evidenceId: source.evidenceId };
  }
  return undefined;
}

/** Answer only a saved amount plus one unambiguous source addition, with both bases exposed. */
export function planningIngredientStepAnswer(meal: PlannedMeal, recipe: Recipe, query: string, step?: { number: number; evidenceId: string; text: string } | null) {
  if (meal.recipeId !== recipe.id || /\b(?:original|source)\b/i.test(query)) return undefined;
  const compound = query.trim().match(/^(how (?:much|many)\s+.+?)(?:,\s*(?:and\s+)?|\s+and\s+|\?\s*)when\s+(?:do|should)\s+(?:i|we)\s+add\s+(.+?)[?.!\s]*$/i);
  if (!compound || !isPlanningQuantityQuestion(compound[1])) return undefined;
  const quantity = planningQuantityAnswer(meal, compound[1]);
  if (quantity.answerStatus !== "answered" || quantity.planningFacts.length !== 1) return undefined;
  const fact = quantity.planningFacts[0], requested = compound[2].replace(/^the\s+/i, "").replace(/\s+in (?:the |this )?(?:whole|entire) recipe$/i, "").trim();
  // A different/reordered planning ingredient cannot borrow a source ingredient
  // ID or instructions just because a saved amount occupies the same index.
  const names = ingredientReferences(fact.name);
  const sourceNames = recipe.ingredients.map(row => ingredientReferences(normalizePlanningIngredient(row).name));
  const sourceLine = sourceNames[fact.ingredientIndex];
  if (!sourceLine || !sameReferences(sourceLine, names)) return undefined;
  const references = names.filter(subject => sourceNames.filter(line => cookingNameMatches(line, subject)).length === 1);
  const pronoun = /^it$/i.test(requested) || (/^them$/i.test(requested) && parseMeasure(fact.measure)?.dimension === "count:clove");
  if (!pronoun && !references.includes(canonicalIngredient(requested))) return undefined;
  const steps = (step ? [step] : recipe.instructions.map((text, index) => ({ evidenceId: `S${index + 1}`, number: index + 1, text })))
    .filter(item => references.some(subject => addsIngredient(item.text, subject)));
  if (step && !steps.length) return { ...quantity, sourceStep: step,
    answer: `${quantity.answer} I couldn't identify an instruction to add ${fact.name} in step ${step.number} of this method.` };
  if (steps.length !== 1) return undefined;
  const direction = steps[0];
  const qualifier = step && savedTotalsForDirection(meal, recipe, direction.text).length
    ? " The saved amount is for the whole dinner." : "";
  return { ...quantity, answerStatus: "answered" as const, answer: `${quantity.answer} Source step ${direction.number}: ${direction.text}${qualifier}`, sourceStep: direction };
}
