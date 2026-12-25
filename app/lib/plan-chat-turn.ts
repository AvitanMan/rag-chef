import { evaluateDinnerCandidates } from "./dinner-candidates";
import { normalizeConstraints } from "./recipe-constraints";
import { callChef } from "./chef-client";
import { ChefServiceError } from "./chef-errors";
import type { ChefApiResponse, ChefProvider, ChefRequest } from "./chef-schema";
import type { HouseholdContext } from "./household";
import { addDateDays, weekStart } from "./kitchen-state";
import { DEFAULT_COOKING_PROFILE, type KitchenState, type PlannedMeal } from "./kitchen-types";
import type { Recipe, RecipeMetadataMap } from "./recipe-types";
import { buildPlanChatPreview, calendarDate, PlanChatActionError, quantityLabel, type PlanChatAction } from "./plan-chat-actions";
import { planChatActionId, type PlanChatClarification } from "./plan-chat-contract";
import { canonicalIngredient, formatMeasure, parseMeasure } from "./quantities";
import { purchaseDraftProblems, shoppingForWeek } from "./shopping-purchases";

export interface PlanChatTurnInput {
  query: string;
  week: string;
  today: string;
  revision: number;
  state: KitchenState;
  recipes: Recipe[];
  metadataByRecipeId?: RecipeMetadataMap;
  contentHashesByRecipeId?: Record<string, string>;
  pendingActions?: PlanChatAction[];
  pendingSeed?: string;
  pendingOccurredAt?: string;
  recipeIds?: string[];
  focusedRecipeId?: string;
  focusedMealId?: string | null;
  suggestionDate?: string;
  clarification?: PlanChatClarification;
  history?: ChefRequest["history"];
  provider?: ChefProvider;
  model?: string;
}

export type PlanChatTurnResult = {
  suggestionDate?: string;
  focusedMealId?: string | null;
  clarification?: PlanChatClarification | null;
  awaitingCorrection?: boolean;
} & (
  | { kind: "answer" | "clarification"; message: string; recipeIds?: string[]; focusedRecipeId?: string | null; clearProposal?: boolean; manualViews?: ("plan" | "pantry" | "shopping" | "recipes")[] }
  | { kind: "proposal"; message: string; actions: PlanChatAction[]; recipeIds?: string[]; focusedRecipeId?: string | null }
);

const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const dayPattern = "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|tonight|today|tomorrow|\\d{4}-\\d\\d-\\d\\d)";
const dinnerDay = "(" + dayPattern + ")(?:'s|’s)?(?: dinner| meal)?";
const numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const portionsPattern = "(\\d+(?:\\.\\d+)?|" + numbers.join("|") + ")";
const resizeRequest = new RegExp("^(?:make|change|resize|set) (?:" + dinnerDay + "|it|that dinner) (?:to |for |serve )?" + portionsPattern + "(?: (servings?|portions?|people|batch(?:es)?))?$", "i");
const suggestionOrdinal = /^(?:the )?(first|second|third|1st|2nd|3rd)(?: one| option| suggestion| recipe)?$/i;
const clarify = (message: string, clearProposal = true): PlanChatTurnResult => ({ kind: "clarification", message, clearProposal });
function propose(actions: PlanChatAction[]): PlanChatTurnResult {
  const last = actions.at(-1);
  return {
    kind: "proposal", message: "Review these changes before applying them.", actions,
    ...(last?.kind === "place" ? { focusedRecipeId: last.recipeId } : {})
  };
}

const chooseRecipeMessage = "Which recipe do you mean? Use its title or an option from the latest suggestions.";
function clarifyPlacement(date: string | undefined, append = false): PlanChatTurnResult {
  if (date && !calendarDate(date)) return clarify("Which calendar day should I use for this dinner?");
  return {
    kind: "clarification", message: chooseRecipeMessage, clearProposal: false, focusedRecipeId: null,
    clarification: { kind: "placement_recipe", ...(date ? { date } : {}), ...(append ? { append } : {}) }
  };
}

function day(input: Pick<PlanChatTurnInput, "week" | "today">, name: string): string {
  const lower = name.toLowerCase();
  const index = weekdays.findIndex(value => value === lower || value.slice(0, 3) === lower);
  if (index >= 0) return addDateDays(input.week, index);
  if (lower === "today" || lower === "tonight") return input.today;
  if (lower === "tomorrow") return addDateDays(input.today, 1);
  return name;
}
export function parseDinnerTransfer(query: string, input: Pick<PlanChatTurnInput, "week" | "today">) {
  const transfer = new RegExp("^(move|swap|switch) " + dinnerDay + " (?:to|with|and) " + dinnerDay + "$", "i").exec(query);
  if (!transfer) return;
  const kind: "move" | "swap" = transfer[1].toLowerCase() === "move" ? "move" : "swap";
  return { kind, from: day(input, transfer[2]), to: day(input, transfer[3]) };
}

function dayMention(text: string, input: PlanChatTurnInput): string | undefined {
  const match = text.match(new RegExp("\\b(" + dayPattern + ")\\b", "i"));
  return match && day(input, match[1]) || undefined;
}
function findFocusedMeal(kitchen: KitchenState, id: string, input: PlanChatTurnInput) {
  return Object.values(kitchen.meals).find(meal => meal.id === id && weekStart(meal.date) === input.week
    && (!input.focusedRecipeId || meal.recipeId === input.focusedRecipeId));
}

function savedDinnersForRecipe(input: PlanChatTurnInput, recipeId: string) {
  return Object.values(input.state.meals).filter(meal => meal.recipeId === recipeId && weekStart(meal.date) === input.week)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function savedDinnerDayPrompt(meals: PlannedMeal[], recipeId: string, request: string): PlanChatTurnResult {
  if (!meals.length) return { ...clarify("That dinner is no longer on this week’s plan. Which dinner do you mean?", false), clarification: null };
  const options = meals.map(meal => {
    const weekday = new Date(meal.date + "T12:00:00Z").toLocaleDateString("en", { weekday: "long", timeZone: "UTC" });
    return `${weekday} (${quantityLabel(meal)})`;
  });
  return { kind: "clarification", message: `Which night’s ${meals[0].title} do you mean? Your plan has ${new Intl.ListFormat("en").format(options)}.`,
    clearProposal: false, clarification: { kind: "saved_dinner_day", recipeId, request } };
}

function ambiguousSavedDinner(input: PlanChatTurnInput, request: string) {
  // Older threads can name a recipe without distinguishing a suggestion from a saved dinner.
  if (input.focusedMealId !== undefined || !input.focusedRecipeId || input.pendingActions?.length) return;
  const meals = savedDinnersForRecipe(input, input.focusedRecipeId);
  if (meals.length > 1 || (meals.length === 1 && input.suggestionDate && meals[0].date !== input.suggestionDate))
    return savedDinnerDayPrompt(meals, input.focusedRecipeId, request);
}
function pendingDate(input: PlanChatTurnInput): string | undefined {
  const action = input.pendingActions?.at(-1);
  if (action && "date" in action) return action.date;
  if (action?.kind === "move") return action.to;
  const recent = input.history?.filter(turn => turn.role === "user").at(-1);
  if (recent) return dayMention(recent.content, input);
}
function quantity(text: string): number {
  const word = numbers.indexOf(text.toLowerCase());
  return word < 0 ? Number(text) : word;
}

function measuredFood(text: string): { name: string; measure: string } | undefined {
  const words = text.trim().split(/\s+/);
  for (let end = Math.min(4, words.length - 1);end > 0;end--) {
    const measure = words.slice(0, end).join(" ");
    if (!parseMeasure(measure)) continue;
    const name = words.slice(end).join(" ").replace(/^of (?:the )?/i, "").trim();
    if (name && !/[;?!]/.test(name) && !/\b(?:then|instead of|but|except|unless)\b/i.test(name)) return { name, measure };
  }
}
function recipeFor(reference: string, input: PlanChatTurnInput): Recipe | undefined {
  const name = reference.toLowerCase().trim().replace(/^the /, "");
  const exact = input.recipes.filter(r => r.title.toLowerCase() === name || r.title.toLowerCase() === reference.toLowerCase());
  if (exact.length === 1) return exact[0];
  const ordinal = suggestionOrdinal.exec(name);
  let id: string | undefined;
  if (ordinal) {
    const position = ["first", "second", "third"].indexOf(ordinal[1]);
    id = input.recipeIds?.[position >= 0 ? position : Number(ordinal[1][0]) - 1];
  } else if (/^(?:it|that|this|that one|this one)$/.test(name)) id = input.focusedRecipeId ?? (input.recipeIds?.length === 1 ? input.recipeIds[0] : undefined);
  return id ? input.recipes.find(r => r.id === id) : undefined;
}
function replacedLast(input: PlanChatTurnInput, action: PlanChatAction): PlanChatTurnResult {
  return propose([...(input.pendingActions ?? []).slice(0, -1), action]);
}

function editText(text: string) {
  return text.trim().replace(/[.?!]+$/, "").replace(/^(?:(?:can|could|would) you (?:please )?|please )/i, "").trim();
}

function revisedMeasure(query: string) {
  const amount = /^(?:make (?:it|that)|change (?:it|that|the amount) to|actually,?)\s+(.+?)(?: instead)?$/i.exec(query)?.[1];
  return amount && parseMeasure(amount) ? amount : undefined;
}

function answerPurchaseAmount(input: PlanChatTurnInput, question: Extract<PlanChatClarification, { kind: "purchase_amount" }>, measure: string): PlanChatTurnResult {
  const problem = purchaseDraftProblems({ measure }).measure;
  if (problem) return { ...clarify(problem + " How much " + question.name + " did you actually buy?", !question.append), clarification: question };
  return propose([...(question.append ? input.pendingActions ?? [] : []), { kind: "purchase", name: question.name, measure }]);
}

function edit(text: string, input: PlanChatTurnInput, append: boolean = false): PlanChatTurnResult | undefined {
  const query = editText(text);
  const previous = input.pendingActions ?? [];
  const pending = previous.at(-1);
  const newAction = (action: PlanChatAction) => {
    const question = input.clarification;
    const answersPurchase = question?.kind === "purchase_amount"
      && (action.kind === "purchase" || action.kind === "check")
      && canonicalIngredient(action.name) === canonicalIngredient(question.name);
    if (answersPurchase && action.kind === "purchase") return answerPurchaseAmount(input, question, action.measure);
    return propose(append || (answersPurchase && question.append) ? [...previous, action] : [action]);
  };
  const deduct = /^deduct matching pantry stock for the dinner on (\d{4}-\d\d-\d\d)$/i.exec(query);
  const skipDeduction = /^mark the dinner on (\d{4}-\d\d-\d\d) cooked without deducting pantry stock$/i.exec(query);
  const completionDate = deduct?.[1] ?? skipDeduction?.[1];
  if (completionDate) {
    const index = previous.findIndex(action => action.kind === "complete" && action.date === completionDate);
    if (index < 0) return clarify("Which proposed dinner completion do you want to change?");
    return propose(previous.map((action, i) => i === index && action.kind === "complete" ? { ...action, deductStock: Boolean(deduct) } : action));
  }
  if (pending?.kind === "complete" && /^(deduct matching pantry stock for this dinner|mark cooked without deducting pantry stock)$/i.test(query))
    return replacedLast(input, { ...pending, deductStock: /^deduct/i.test(query) });
  const amount = revisedMeasure(query);
  if (amount && pending && "measure" in pending)
    return replacedLast(input, { ...pending, measure: amount });

  if (pending && "measure" in pending) {
    const fraction = /^(?:(?:let['’]s )?(?:only )?(?:buy|get|use|record) |make (?:it|that) )?(half|double)(?: (?:of )?(?:that|the)(?: amount| purchase)?(?: (.+))?)?$/i.exec(query);
    const parsed = parseMeasure(pending.measure);
    if (fraction && parsed && (!fraction[2] || canonicalIngredient(fraction[2]) === canonicalIngredient(pending.name))) {
      if (input.clarification?.kind === "purchase_amount")
        return clarify("How much " + input.clarification.name + " did you actually buy? Enter the full amount.");
      const factor = fraction[1].toLowerCase() === "half" ? 0.5 : 2;
      return replacedLast(input, { ...pending, measure: formatMeasure(parsed.quantity * factor, parsed.unit) });
    }
  }
  const transfer = parseDinnerTransfer(query, input);
  if (transfer) return newAction(transfer);
  const resize = resizeRequest.exec(query);
  if (resize) {
    // A failed placement's day identifies the slot, but the recipe is still unresolved.
    if (!resize[1] && input.clarification?.kind === "placement_recipe")
      return clarifyPlacement(input.clarification.date, input.clarification.append);
    if (!resize[1] && input.history?.at(-1)?.role === "assistant" && input.history.at(-1)?.content === chooseRecipeMessage)
      return clarifyPlacement(pendingDate(input));
    const ambiguous = !resize[1] && ambiguousSavedDinner(input, query);
    if (ambiguous) return ambiguous;
    // A swap mentions two dates. Follow the meal in the preview instead of the first date in history.
    const dinner = previous.findLast(action => "date" in action || "from" in action);
    const date = resize[1] ? day(input, resize[1])
      : dinner?.kind === "swap" ? dinnerReference(input, "it").meal?.date
      : !pending && input.focusedMealId ? findFocusedMeal(input.state, input.focusedMealId, input)?.date : pendingDate(input);
    const swapped = dinner?.kind === "swap" && (date === dinner.from || date === dinner.to);
    if (!date || (!resize[1] && dinner?.kind === "swap" && !swapped)) return clarify("Which day’s dinner should I resize?");
    const portions = quantity(resize[2]);
    const action: PlanChatAction = { kind: "resize", date, portions, ...(/^batch/i.test(resize[3] ?? "") ? { unit: "batches" as const } : {}) };
    const revising = pending?.kind === "resize" && pending.date === date;
    const prior = revising ? previous.slice(0, -1) : previous;
    const placement = prior.at(-1);
    if (placement?.kind === "place" && placement.date === date) {
      // Placement portions are servings. Batch recipes start at one batch, so returning to one drops the resize.
      if (action.unit !== "batches") return propose([...prior.slice(0, -1), { ...placement, portions }]);
      if (portions === 1 && !input.recipes.find(recipe => recipe.id === placement.recipeId)?.servings) return propose(prior);
      return propose([...prior, action]);
    }
    if (revising || swapped || (pending?.kind === "move" && pending.to === date)) return propose([...prior, action]);
    return newAction(action);
  }
  const remove = new RegExp("^(?:remove|clear|delete) " + dinnerDay + "$", "i").exec(query);
  if (remove) return newAction({ kind: "remove", date: day(input, remove[1]) });
  if (/^(?:fill|plan)(?: all| the)? (?:remaining |other )?empty (?:days|nights|dinners)(?: (?:this|for the) week)?$/i.test(query))
    return newAction({ kind: "fill" });

  const undo = new RegExp("^undo (?:cooking |cooked (?:for )?)?" + dinnerDay + "(?: completion| cooked)?$", "i").exec(query);
  if (undo) return newAction({ kind: "undo_cooked", date: day(input, undo[1]) });
  const complete = new RegExp("^(?:mark )?" + dinnerDay + " (?:as )?cooked(?: (?:and |with )?(deduct(?:ing)? (?:matching )?(?:pantry )?stock))?$", "i").exec(query)
    ?? new RegExp("^(?:i cooked|complete) " + dinnerDay + "$", "i").exec(query);
  if (complete) return newAction({ kind: "complete", date: day(input, complete[1]), deductStock: Boolean(complete[2]) });

  const check = /^(?:check (?:off )?(.+?)(?: as bought)?|mark (.+?) (?:as )?bought|uncheck (.+?))$/i.exec(query);
  if (check) return newAction({ kind: "check", name: check[1] ?? check[2] ?? check[3], bought: !check[3] });
  const buy = /^(?:(?:i |we )?(?:bought|purchased)|record (?:a |the )?purchase(?: of)?|record buying)\s+(.+)$/i.exec(query);
  if (buy) {
    const food = measuredFood(buy[1]);
    if (food) return newAction({ kind: "purchase", ...food });
    const name = buy[1].trim();
    if (name.length > 200) return clarify("Which ingredient did you buy, and how much?");
    return {
      kind: "clarification", message: "How much " + name + " did you actually buy? You can also say “check off " + name + "” to mark the shopping row bought.",
      clearProposal: !append, clarification: { kind: "purchase_amount", name, append }
    };
  }
  const add = /^add (.+?)(?: to (?:the |my |our )?pantry)?$/i.exec(query);
  if (add) {
    const food = measuredFood(add[1]);
    if (food) return newAction({ kind: "pantry_add", ...food });
  }
  const set = /^(?:set|adjust|change) (?:the )?(?:pantry )?(.+?)(?: (?:in (?:the )?pantry|stock))? to (.+)$/i.exec(query);
  if (set && parseMeasure(set[2])) return newAction({ kind: "pantry_set", name: set[1], measure: set[2] });

  const place = /^(?:use|choose|put|save|schedule|plan|replace with)\s+(.+)$/i.exec(query);
  if (place) {
    const args = place[1].replace(/\s+instead$/i, "");
    const when = new RegExp("^(.+?) (?:for |on )?" + dinnerDay + "$", "i").exec(args);
    const reference = when ? when[1] : args;
    const recipe = recipeFor(reference, input);
    const clarification = input.clarification?.kind === "placement_recipe" ? input.clarification : undefined;
    const optionDate = suggestionOrdinal.test(reference) ? input.suggestionDate : undefined;
    const date = when ? day(input, when[2]) : clarification?.date ?? optionDate ?? pendingDate(input) ?? input.suggestionDate;
    if (recipe) {
      if (!date) return { kind: "clarification", message: "Which day should I plan " + recipe.title + " for?", focusedRecipeId: recipe.id, clarification: null, awaitingCorrection: true };
      const action: PlanChatAction = { kind: "place", date, recipeId: recipe.id };
      if (pending?.kind === "place" && pending.date === date) return replacedLast(input, { ...action, ...(pending.portions ? { portions: pending.portions } : {}) });
      return clarification?.append ? propose([...previous, action]) : newAction(action);
    }
    if (/^(?:(?:the )?(?:first|second|third)|it|that one|this one)\b/i.test(reference)) return clarifyPlacement(date, append || clarification?.append);
  }
}

// Only use a short answer as a continuation of an actual clarification.
// Each proposed edit still goes through the same domain validation and review.
function continuation(input: PlanChatTurnInput): PlanChatTurnResult | undefined {
  const previous = input.history?.at(-1);
  const request = input.history?.filter(message => message.role === "user").at(-1);
  const response = editText(input.query);
  const clarification = input.clarification;
  // “Make it 50 g” answers the open question, even if an earlier item also has an amount.
  const measure = revisedMeasure(response) ?? (parseMeasure(response) ? response : undefined);
  if (clarification?.kind === "purchase_amount" && measure) return answerPurchaseAmount(input, clarification, measure);
  if (clarification?.kind === "placement_recipe" && recipeFor(response, input))
    return edit("Use " + response, input, clarification.append);
  // Old threads can resume a clarification issued before structured context was stored.
  if (previous?.role !== "assistant" || !request) return;
  if (previous.content.startsWith("How much ") && previous.content.includes("did you actually buy?") && measure) {
    const name = previous.content.slice(9, previous.content.indexOf(" did you actually buy?"));
    return propose([{ kind: "purchase", name, measure }]);
  }
  if (previous.content.startsWith("Which dinner do you mean?") && recipeFor(response, input))
    return dinnerIdeas({ ...input, query: "Why " + response + "?" });
  if (!new RegExp("^" + dayPattern + "$", "i").test(response)) return;
  if (previous.content.startsWith("Which day should I plan ") && input.focusedRecipeId)
    return propose([{ kind: "place", date: day(input, response), recipeId: input.focusedRecipeId }]);
  if (previous.content === "Which day’s dinner should I resize?")
    return edit(request.content.replace(/\b(it|that dinner)\b/i, response + "'s dinner"), input);
}

function localEdit(query: string, input: PlanChatTurnInput): PlanChatTurnResult | undefined {
  const additive = /^(?:also|and(?: then)?)\s+/i.test(query.trim());
  const request = query.trim().replace(/^(?:also|and(?: then)?)\s+/i, "");
  const parts = request.split(/\s*(?:;|\band (?:then )?(?=(?:move|swap|set|add|mark|check|remove|fill|make|use|put|record|resize)\b))\s*/i).filter(Boolean);
  if (parts.length <= 1) return edit(request, input, additive);
  let pendingActions = input.pendingActions ?? [];
  let focus: string | null | undefined = input.focusedRecipeId;
  for (const [index, part] of parts.entries()) {
    const result = edit(part, { ...input, pendingActions, focusedRecipeId: focus ?? undefined }, additive || index > 0);
    if (!result) return;
    if (result.kind !== "proposal") return clarify("I need a little more detail to preview the whole request. " + result.message);
    pendingActions = result.actions;
    if (result.focusedRecipeId !== undefined) focus = result.focusedRecipeId;
  }
  return { ...propose(pendingActions), focusedRecipeId: focus };
}

const comparisonSeed = "what-if";

function previewActions(input: PlanChatTurnInput, actions: PlanChatAction[]) {
  return buildPlanChatPreview({ ...input, actions,
    metadataByRecipeId: input.metadataByRecipeId ?? {}, contentHashesByRecipeId: input.contentHashesByRecipeId ?? {},
    seed: input.pendingSeed ?? comparisonSeed, occurredAt: input.pendingOccurredAt ?? input.today + "T12:00:00.000Z" });
}

function uncheckedShopping(state: KitchenState, { week, today }: PlanChatTurnInput) {
  return shoppingForWeek(state, week, today).filter(row => !state.shoppingChecked[row.key]).map(row =>
    row.name + " " + row.measure + (row.needsReview ? " (review amount)" : "")).join(", ") || "nothing left unchecked";
}

// This is a read-only comparison. Keep the original proposal and any unanswered correction.
function skippingDraft(input: PlanChatTurnInput, query: string, appliesDraft: boolean): PlanChatTurnResult | undefined {
  const actions = input.pendingActions;
  if (!actions?.length || !/^(?:if|what|how|would|will|do|which|show|compare|suppose)\b/i.test(query)) return;
  const skipped = /\b(?:skip(?:ped)?|without applying|(?:don't|do not|won't|will not|didn't|did not) apply)\s+(?:(?:(?:this|that|the|my|our) )?(?:(?:pending|proposed|reviewed) )?(purchase|proposal|draft|changes?)|it|them)\b/i.exec(query);
  const either = /\b(?:apply or skip|skip or apply|with and without applying|whether (?:i|we) apply)\b/i.test(query);
  if (!skipped && !either) return;
  // "Skip or apply this purchase" and "apply this purchase ... skip it" refer to the same item.
  const subject = skipped?.[1] ?? /\bapply(?:ing)? (?:this |that |the |my |our )?(?:pending |proposed |reviewed )?(purchase|proposal|draft|changes?)\b/i.exec(query)?.[1];
  const purchaseOnly = subject?.toLowerCase() === "purchase" && actions.length > 1;
  let without = input.state;
  if (purchaseOnly) {
    const rest = actions.filter(action => action.kind !== "purchase");
    if (rest.length !== actions.length - 1) return clarify("Which purchase should I leave out of the comparison?", false);
    without = previewActions(input, rest).next;
  }
  const lines = [(purchaseOnly ? "To buy without the purchase: " : "To buy without applying: ") + uncheckedShopping(without, input) + "."];
  if (either || (appliesDraft && !/\bbut (?:skip|without)\b/i.test(query))) {
    lines.push("To buy after Apply: " + uncheckedShopping(previewActions(input, actions).next, input) + ".");
  }
  return { kind: "answer", message: lines.join("\n") };
}

/** A what-if question may simulate the exact reviewed actions, but never creates an actionable proposal. */
function planningQuestion(input: PlanChatTurnInput): PlanChatTurnResult | undefined {
  const query = input.query.trim().replaceAll("’", "'");
  // Match affirmative application of the draft at either end of a what-if.
  const applyDraft = /\b(?:(?:if|when|suppose) (?:i|we) (?:also )?appl(?:y|ied)|after (?:applying|(?:i|we) appl(?:y|ied))|and (?:then )?appl(?:y|ied))\s+(?:(?:this|that|the|these|those|my|our) (?:proposed |pending |reviewed )?(?:purchase|proposal|draft|changes?)|it|them|this|that)\b/i;
  const isHypothetical = /^(?:if |what (?:if|would|happens)|would .* if |how .* if |after applying |suppose )/i.test(query);
  const includeDraft = isHypothetical && applyDraft.test(query);
  const asksAboutDraft = includeDraft || Boolean(input.pendingActions?.length)
    && /^(?:what|how|would|will|do|which|why|show)\b/i.test(query)
    && /\b(?:proposal|proposed|draft|after (?:that|applying)|if (?:i|we) apply)\b/i.test(query)
    && /\b(?:buy|shopping|groceries|change|changes|need|happen|apply|applied)\b/i.test(query);
  const change = isHypothetical && query.match(/\b(move[d]?|reschedul(?:e|ed)|swap(?:ped)?|switch(?:ed)?|resiz(?:e|ed)|chang(?:e|ed)|ma(?:ke|de))\s+(.+)/i);
  let actions = input.pendingActions ?? [];
  if (includeDraft && !actions.length) return clarify("Which proposal would you like to include in this comparison?", false);
  if (change) {
    const verb = change[1].toLowerCase();
    const command = /^(move|reschedul)/.test(verb) ? "move" : /^(swap|switch)/.test(verb) ? "swap" : "make";
    const args = change[2].replace(applyDraft, "").replace(/,\s*(?:what|which|how|would|will)\b.*$/i, "").replace(/[.!?]+$/, "").trim();
    const action = localEdit((includeDraft ? "also " : "") + command + " " + args, { ...input, pendingActions: includeDraft ? actions : [] });
    if (action?.kind !== "proposal") return clarify("Which dinner and dates or portions should I compare with the saved plan?", false);
    actions = action.actions;
  }
  try {
    if (!change) {
      const skipped = skippingDraft(input, query, includeDraft);
      if (skipped) return skipped;
      if (!asksAboutDraft) return;
    }
    const preview = previewActions(input, actions);
    const shopping = preview.shoppingDelta.map(row =>
      row.name + ": " + (row.before ?? "none") + " → " + (row.after ?? "none") + (row.needsReview ? " · check amount" : ""));
    const message = ["Compared with your saved week:", ...preview.changes, shopping.length ? "Weekly shopping:" : "Weekly shopping quantities stay the same.", ...shopping];
    if ((asksAboutDraft || change) && /\b(?:buy|shopping|groceries|need)\b/i.test(query)) {
      const label = change ? "To buy in this scenario: " : "To buy after Apply: ";
      message.push(label + uncheckedShopping(preview.next, input) + ".");
    }
    return { kind: "answer", message: message.join("\n") };
  } catch (error) {
    if (!(error instanceof PlanChatActionError)) throw error;
    return clarify(error.message, false);
  }
}

function shoppingAnswer(input: PlanChatTurnInput): PlanChatTurnResult | undefined {
  const query = input.query.trim().toLowerCase().replace(/[.!?]+$/, "");
  const all = /^(?:show (?:me )?(?:the |my |our )?(?:grocery|shopping) list|what (?:else )?(?:do (?:i|we) (?:still )?need to (?:buy|shop for)|(?:is|’s|'s) (?:on|missing from) (?:the |my |our )?shopping list))(?: (?:this|for the) week)?$/.test(query);
  const ingredient = /^(?:why (?:do (?:i|we) (?:still )?need|(?:is|are) (.+?) on (?:the |my |our )?(?:grocery|shopping) list)|how much (.+?) (?:do (?:i|we) (?:still )?need (?:to buy|for (?:the|this) week)|should (?:i|we) buy))(?: (?:more |another )?(.+?))?$/.exec(query);
  if (!all && !ingredient) return;
  const name = ingredient && (ingredient[1] ?? ingredient[2] ?? ingredient[3]);
  if (!all && !name) return;
  const rows = shoppingForWeek(input.state, input.week, input.today);
  const matching = all ? rows : rows.filter(row => canonicalIngredient(row.name) === canonicalIngredient(name!.replace(/^more /i, "")));
  if (!matching.length) return { kind: "answer", message: all ? "The saved dinners have no shopping rows for this week." : "There is no " + name + " row on this week’s saved shopping list." };
  return {
    kind: "answer", message: matching.map(row => {
      const notes = row.notes.length ? "\n" + row.notes.join("\n") : "";
      const status = input.state.shoppingChecked[row.key] ? " marked Bought on Shopping" : " to buy";
      return row.name + ": " + row.measure + status + (row.needsReview ? " · review amount" : "") + ". The saved dinners need " + row.requiredMeasure
        + (row.pantryMeasure ? ", with " + row.pantryMeasure + " covered by pantry stock." : ".") + notes;
    }).join("\n")
  };
}

const dinnerPronoun = /^(?:that one|this one|it)$/i;

function dinnerReference(input: PlanChatTurnInput, reference?: string, namedDate?: string): { kitchen: KitchenState; meal?: PlannedMeal; reply?: PlanChatTurnResult } {
  const actions = input.pendingActions ?? [];
  let kitchen = input.state;
  if (reference && actions.length) {
    try { kitchen = previewActions(input, actions).next; }
    catch (error) {
      if (error instanceof PlanChatActionError) return { kitchen, reply: clarify(error.message, false) };
      throw error;
    }
  }
  if (!reference || !dinnerPronoun.test(reference)) return { kitchen };
  const index = actions.findLastIndex(action => action.kind === "place" && (!input.focusedRecipeId || action.recipeId === input.focusedRecipeId));
  const id = index >= 0 ? planChatActionId(input.pendingSeed ?? comparisonSeed, index) : input.focusedMealId;
  if (!id) return { kitchen, reply: namedDate ? undefined : ambiguousSavedDinner(input, input.query) };
  const meal = findFocusedMeal(kitchen, id, input);
  return meal || namedDate ? { kitchen, meal } : { kitchen, reply: clarify(index >= 0
    ? "That dinner is no longer in the proposal. Which dinner should I explain?"
    : "That dinner is no longer on this week’s plan. Which dinner do you mean?", false) };
}

const question = /^(?:what|which|who|when|where|why|how|is|are|does|do (?:i|we)|can (?:i|we)|should (?:i|we)|explain|tell me about|suggest|recommend|find|show me)\b/i;
function dinnerIdeas(input: PlanChatTurnInput): PlanChatTurnResult | undefined {
  const text = input.query.trim().replace(/[.?!]+$/, "");
  const request = new RegExp("^(?:(?:suggest|recommend|show me|give me|find)(?: (?:some|a|three|3))? (?:dinners?|dinner (?:ideas|suggestions|options)|recipes?)|what (?:can|should|could) (?:we|i) (?:make|cook)(?: for dinner)?)(?: (?:for |on )?" + dayPattern + ")?$", "i");
  const why = new RegExp("^why (?:(?:does|would|will) )?(that one|this one|it|the (?:first|second|third)(?: one| option| suggestion| recipe)?)(?: (?:fits?|works?))?(?: (?:for |on )" + dayPattern + ")?$", "i").exec(text);
  if (!request.test(text) && !why) return;
  const namedDate = dayMention(text, input);
  const { kitchen: reviewedKitchen, meal: placement, reply } = dinnerReference(input, why?.[1], namedDate);
  if (reply) return reply;
  const target = placement ? input.recipes.find(recipe => recipe.id === placement.recipeId) : why ? recipeFor(why[1], input) : undefined;
  if (why && !target) return clarify("Which dinner do you mean? Ask about the first, second, or third suggestion.", false);
  const date = namedDate ?? placement?.date ?? (why ? input.suggestionDate : undefined)
    ?? pendingDate(input) ?? (input.today >= input.week && input.today < addDateDays(input.week, 7) ? input.today : input.week);
  if (!calendarDate(date)) return clarify("Which calendar day should I use for these dinner ideas?", false);
  const dinner = reviewedKitchen.meals[date];
  const plannedMeal = dinner?.status === "planned" && dinner.recipeId === target?.id ? dinner : undefined;
  const candidates = evaluateDinnerCandidates({
    recipes: target ? [target] : input.recipes, kitchen: plannedMeal ? reviewedKitchen : input.state, plannedMeal, today: input.today, date, portions: null,
    metadata: input.metadataByRecipeId ?? {}, constraints: normalizeConstraints(input.state.cookingProfile ?? DEFAULT_COOKING_PROFILE),
    contentHashesByRecipeId: input.contentHashesByRecipeId,
  }).slice(0, 3);
  if (!candidates.length) return { kind: "answer", message: "I couldn’t find an eligible dinner in the current catalog.", recipeIds: [], focusedRecipeId: null };
  if (target && why) {
    const { readiness, reason } = candidates[0];
    const shopping = readiness.shopping.map(row => row.name + " " + row.measure + (row.needsReview ? " (review amount)" : ""));
    const basis = plannedMeal && reviewedKitchen !== input.state ? " in this proposal" : "";
    const newReference = namedDate || !dinnerPronoun.test(why[1]);
    const savedId = namedDate && plannedMeal && plannedMeal.id === input.state.meals[date]?.id ? plannedMeal.id : null;
    return { kind: "answer", focusedRecipeId: target.id,
      ...(newReference ? { focusedMealId: savedId } : {}),
      message: target.title + " for " + date + basis + ". " + (reason ?? "") + (shopping.length ? " After this week’s reservations, its shopping needs are " + shopping.join(", ") + "." : " The measured ingredients are covered.") };
  }
  return {
    kind: "answer", message: "Dinner ideas for " + date + ":\n" + candidates.map(({ recipe, reason }, i) => (i + 1) + ". " + recipe.title + (reason ? " — " + reason : "")).join("\n"),
    recipeIds: candidates.map(row => row.recipe.id), focusedRecipeId: null, suggestionDate: date
  };
}

async function groundedAnswer(input: PlanChatTurnInput, household: HouseholdContext, signal: AbortSignal | undefined, chef: typeof callChef): Promise<PlanChatTurnResult> {
  const previousIds = input.recipeIds ?? [];
  const ordinal = input.query.match(/\b((?:the )?(?:first|second|third)(?: one| recipe| dish| option)?|that one|this one|it)\b/i);
  const namedDate = dayMention(input.query, input);
  const { meal, reply } = dinnerReference(input, ordinal?.[1], namedDate);
  if (reply) return reply;
  const focus = meal ? input.recipes.find(recipe => recipe.id === meal.recipeId) : ordinal && recipeFor(ordinal[1], input);
  if (ordinal && !focus && previousIds.length > 1)
    return clarify("Which suggestion do you mean? Say first, second, third, or use the recipe title.", false);
  const date = namedDate ?? meal?.date ?? (focus ? input.suggestionDate ?? pendingDate(input) : undefined);
  const targetDate = date ?? (input.today >= input.week && input.today < addDateDays(input.week, 7) ? input.today : input.week);
  if (!calendarDate(targetDate)) return clarify("Which calendar day should I use for this question?", false);
  const saved = date && input.state.meals[date];
  const discovery = /^(?:suggest|recommend|find|what (?:can|could|should) (?:i|we) (?:make|cook)|show me .*dinner)/i.test(input.query);
  const recipeId = focus?.id || (!discovery && saved ? saved.recipeId : undefined);
  const savedMeal = saved && saved.recipeId === recipeId && (namedDate || !meal || meal.id === saved.id) ? saved : undefined;
  const profile = input.state.cookingProfile ?? DEFAULT_COOKING_PROFILE;
  const result = await chef("answer", {
    household, input: {
      query: input.query, profile, provider: input.provider, model: input.model, history: input.history,
      context: {
        purpose: "planning", kitchenRevision: input.revision, today: input.today, targetDate,
        ...(recipeId ? { recipeId } : {}), ...(savedMeal ? { mealDate: savedMeal.date, mealId: savedMeal.id } : {}), previousRecipeIds: previousIds
      },
    }
  }, signal);
  if (!result.ok) return chefUnavailable(result, signal, ["recipes", "plan"]);
  const answer = await result.json() as ChefApiResponse;
  const ids = answer.recommendations.map(row => row.recipeId);
  const options = ids.map((id, i) => {
    const title = answer.recipes.find(recipe => recipe.id === id)?.title;
    return title ? String(i + 1) + ". " + title : "";
  }).filter(Boolean);
  const sources = answer.sourceFacts.map(fact => {
    const source = answer.citations.find(citation => citation.recipeId === fact.recipeId);
    return source ? source.title + " (" + source.sourceName + "): " + fact.fact : fact.fact;
  });
  return {
    kind: answer.answerStatus === "needs_clarification" ? "clarification" : "answer",
    message: [answer.answer, ...options, ...sources, ...answer.warnings].filter(Boolean).join("\n"), clearProposal: false,
    ...(ids.length && !recipeId ? { recipeIds: ids.slice(0, 3), focusedRecipeId: null, suggestionDate: targetDate } : recipeId ? { focusedRecipeId: recipeId,
      ...(namedDate || ordinal && !dinnerPronoun.test(ordinal[1]) ? { focusedMealId: namedDate ? savedMeal?.id ?? null : null } : {}) } : {})
  };
}

async function chefUnavailable(response: Response, signal: AbortSignal | undefined, manualViews: ("plan" | "pantry" | "shopping" | "recipes")[], awaitingCorrection = false): Promise<PlanChatTurnResult> {
  signal?.throwIfAborted();
  const body = await response.json() as { error?: { code?: string; message?: string } };
  if ([401, 403, 409, 429].includes(response.status)) throw new ChefServiceError(response.status, body.error?.code ?? "chef_unavailable", body.error?.message ?? "Refresh the kitchen and retry.");
  return { kind: "clarification", clearProposal: false, awaitingCorrection, manualViews, message: "Chef is unavailable for that request. You can use the manual controls below or try “move Friday’s dinner to Thursday” or “I bought 100 g of rice”." };
}

export async function interpretPlanChatTurn(input: PlanChatTurnInput, household: HouseholdContext, signal?: AbortSignal, chef = callChef): Promise<PlanChatTurnResult> {
  const outstanding = input.clarification;
  if (outstanding?.kind === "saved_dinner_day" && outstanding.recipeId === input.focusedRecipeId) {
    const response = new RegExp("^(?:on )?(" + dayPattern + ")[.?!]?$", "i").exec(input.query.trim());
    if (response) {
      const date = day(input, response[1]);
      const meal = input.state.meals[date];
      if (meal?.recipeId !== outstanding.recipeId || weekStart(date) !== input.week)
        return savedDinnerDayPrompt(savedDinnersForRecipe(input, outstanding.recipeId), outstanding.recipeId, outstanding.request);
      const resolved = { ...input, query: outstanding.request, clarification: undefined, focusedMealId: meal.id };
      const resize = resizeRequest.exec(resolved.query);
      const answer = resize && !resize[1] ? edit(resolved.query.replace(/\b(?:it|that dinner)\b/i, date), resolved)
        : question.test(resolved.query) ? dinnerIdeas(resolved) ?? await groundedAnswer(resolved, household, signal, chef) : undefined;
      if (answer) return { ...answer, focusedRecipeId: meal.recipeId, focusedMealId: meal.id, clarification: null };
      return { ...clarify("Which change would you like to make to that dinner?", false), focusedMealId: meal.id, clarification: null };
    }
  }
  const direct = continuation(input) ?? planningQuestion(input) ?? shoppingAnswer(input) ?? localEdit(input.query, input) ?? dinnerIdeas(input);
  if (direct) return direct;
  if (question.test(input.query)) return groundedAnswer(input, household, signal, chef);
  const result = await chef("plan-intent", {
    household, input: {
      query: input.query, history: input.history ?? [], provider: input.provider ?? "ollama", model: input.model,
      week: input.week, today: input.today,
      dinners: Object.values(input.state.meals).filter(meal => meal.date >= input.week && meal.date < addDateDays(input.week, 7))
        .map(({ date, title, status, locked }) => ({ date, title, status, locked })),
      pending: (input.pendingActions ?? []).map(action => {
        const fields = Object.fromEntries(Object.entries(action).filter(([key]) => !["itemKey", "batchId", "recipeId"].includes(key)));
        if (action.kind === "place") fields.recipe = input.recipes.find(recipe => recipe.id === action.recipeId)?.title;
        return JSON.stringify(fields);
      }), suggestions: (input.recipeIds ?? []).map(id => input.recipes.find(r => r.id === id)?.title).filter(Boolean),
    }
  }, signal);
  if (!result.ok) return chefUnavailable(result, signal, ["plan", "pantry", "shopping"], true);
  const intent = await result.json() as { kind: "edit" | "question" | "clarify"; request: string };
  if (intent.kind === "question") return groundedAnswer(input, household, signal, chef);
  if (intent.kind === "edit") {
    const parsed = localEdit(intent.request, input);
    if (parsed) return parsed;
  }
  return { kind: "clarification", clearProposal: false, awaitingCorrection: true, manualViews: ["plan", "pantry", "shopping"], message: "What would you like to change? Include the dinner day or the pantry item and amount, or use the manual controls below." };
}
