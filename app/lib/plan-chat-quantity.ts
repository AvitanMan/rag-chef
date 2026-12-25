import type { callChef } from "./chef-client";
import { ChefServiceError } from "./chef-errors";
import type { HouseholdContext } from "./household";
import type { PlanChatTurnInput, PlanChatTurnResult } from "./plan-chat-turn";
import { formatMeasure, parseMeasure } from "./quantities";

const quarter = /\b(?:(?:a|one) quarter|quarter|(?:a|one)[ -]fourth|one part (?:in|out of) four(?: equal parts)?|25\s*percent|1\/4)\b|\b25\s*%(?!\w)|¼/gi;
const relativePurchase = /\b(?:purchase|draft|proposed (?:size|quantity|amount)|(?:that|this|its) (?:current )?(?:quantity|amount|size)|(?:make|reduce|trim|cut|scale|set|increase|change) (?:it|that)|fraction of (?:that|it))\b/;
const directRevision = /^(?:make (?:it|that) fraction(?: of (?:that|it|the purchase))?|(?:reduce|cut|trim) (?:it|that|the purchase) by fraction)$/;
const directQuestion = /^(?:how much (?:would|is)|how many grams (?:would|is|are)|what (?:would|is)) fraction(?: of (?:this|that|it|the purchase|the (?:proposed|pending) purchase|purchased_item))?(?: be| weigh| in grams)?$/;
const weightQuestion = /(?:^|[.:!?]\s+)(?:how much would|what (?:does|would)) fraction of [^.!?]+ (?:weigh|come to in grams)[.!?]*$/;
const purchaseOperand = /^(?:(?:the |my |our |that |this |its )?(?:(?:pending|original|proposed|current|reviewed) )?(?:purchased_item(?: purchase)?|quantity|amount|purchase|size)|that|this|it)(?:$| (?:in grams|please|instead|weighs?|be|would|for me|how|come to)\b)/;

function clarification(message: string): PlanChatTurnResult {
  return { kind: "clarification", message, clearProposal: false };
}

export async function purchaseQuantityTurn(input: PlanChatTurnInput, household: HouseholdContext,
  signal: AbortSignal | undefined, chef: typeof callChef): Promise<PlanChatTurnResult | undefined> {
  const query = input.query.toLowerCase().replace(/’/g, "'").trim();
  const normalized = query.replace(quarter, "fraction");
  if (normalized === query) return;
  const pending = input.pendingActions ?? [];
  const purchase = pending.find(action => action.kind === "purchase");
  if (!purchase) return;
  // A new receipt, an absolute measurement, or a recipe question has its own route.
  if (/\b(?:dinner|recipe|cook|bake|servings?|ingredient|shopping list|need to buy)\b/.test(query)
    || /^(?:i bought|add |set pantry|put )/.test(query)
    || /\bfraction(?: of (?:a|an|one))?\s+(?:hours?|minutes?|cups?|t(?:ea|able)spoons?|tbsp|tsp|kg|kilograms?|g|grams?|ml|lit(?:er|re)s?|oz|ounces?|pounds?|lb|cans?)\b/.test(normalized)) return;
  const item = purchase.name.toLowerCase().replace(/[.*+?^{}()|[\]\\$]/g, "\\$&");
  const wording = normalized.replace(new RegExp("(?<![\\p{L}\\p{N}])" + item + "(?![\\p{L}\\p{N}])", "gu"), "purchased_item")
    .replace(/[,.!?]/g, " ").replace(/\s+/g, " ").trim();
  const revise = directRevision.test(wording);
  const explain = directQuestion.test(wording) || weightQuestion.test(normalized) || /^(?:just )?tell me the weight of fraction of /.test(wording)
    || /^(?:just )?tell me what fraction of .+ weighs?$/.test(wording)
    || /^if (?:i|we) (?:took|used) (?:only )?fraction of .+ how (?:many grams|much) would that be$/.test(wording)
    || /^(?:how much|what amount) would be left after taking fraction$/.test(wording);
  const namedQuantity = wording.includes("purchased_item") && /\b(?:amount|quantity|weight|weighs?|grams|how much|make|set|reduce|scale|leave)\b/.test(wording);
  if (!revise && !explain && !relativePurchase.test(wording) && !namedQuantity && !/^(?:i reckon )?fraction would do$/.test(wording)) return;
  if (pending.length !== 1)
    return clarification("Which purchase and starting amount should I use for that calculation?");
  const operand = wording.match(/\bfraction of (.+)/)?.[1];
  const namedReview = wording.match(/\b(?:the|this|that|my|our) ([\p{L}_-]+) (?:purchase|draft)\b/u)?.[1];
  const explicitTarget = wording.match(/\b(?:set|scale|trim|reduce|cut|change|lower) (.+?) (?:down )?(?:to|by) fraction\b/)?.[1];
  if (namedReview && !["purchased_item", "pending", "proposed", "reviewed", "current"].includes(namedReview)
    || explicitTarget && !/^(?:it|that|this|(?:(?:that|this|my|the|our|proposed|pending|current) )*(?:purchased_item(?: draft| purchase)?|amount|quantity|purchase|draft))$/.test(explicitTarget)
    || operand && !purchaseOperand.test(operand) || (wording.match(/\bfraction\b/g)?.length ?? 0) !== 1
    || /[;\d½¾⅓⅔⅛⅜⅝⅞]|\b(?:half|double|or|plus|minus|and then|and (?:check|mark|set|make|buy)|multiply|divide|increase[sd]?|larger|fraction more|more than|extra|add)\b/.test(wording))
    return clarification("Which amount of " + purchase.name + " should I use? You can also give the exact amount to review.");

  const measure = parseMeasure(purchase.measure);
  if (!measure?.quantity) return clarification("What measured amount of " + purchase.name + " should I start from?");
  if (/\b(?:grams?|g|weighs?|weight)\b/.test(wording) && measure.dimension !== "mass")
    return clarification("The purchase is measured as " + purchase.measure + ". What weight should I use for " + purchase.name + "?");
  const remainder = /\b(?:reduce|trim|cut|lower|decrease|scale down)\b.*\bby fraction\b|\bfraction (?:off|less)\b|\b(?:take|took|taking) fraction out\b|\b(?:left|remaining) after (?:taking |using )?fraction\b/.test(wording);
  if (!remainder && /\b(?:by|off|less|left|remaining|after)\b/.test(wording))
    return clarification("Do you mean one quarter of the purchase, or the amount left after removing a quarter?");

  const quantity = measure.quantity * (remainder ? 0.75 : 0.25);
  const result = formatMeasure(quantity, measure.unit);
  if (Math.abs((parseMeasure(result)?.quantity ?? 0) - quantity) > Number.EPSILON * quantity)
    return clarification("That result needs more precision than the purchase supports. What measured amount should I use?");

  let intent: unknown;
  if (revise) intent = "revise";
  else if (explain) intent = "explain";
  else {
    const response = await chef("plan-intent", { household, input: {
      task: "purchase_quantity", query: input.query, name: purchase.name, model: input.provider === "openai" ? undefined : input.model,
    } }, signal);
    if (!response.ok) {
      signal?.throwIfAborted();
      if ([401, 403, 409, 429].includes(response.status)) {
        const body = await response.json() as { error?: { code?: string; message?: string } };
        throw new ChefServiceError(response.status, body.error?.code ?? "chef_unavailable", body.error?.message ?? "Refresh the kitchen and retry.");
      }
    } else {
      const body: unknown = await response.json();
      if (body && typeof body === "object" && "intent" in body && Object.keys(body).length === 1) intent = body.intent;
    }
  }
  if (intent === "revise") return { kind: "proposal", message: "Review the revised purchase before applying it.", actions: [{ ...purchase, measure: result }] };
  const explanation = (remainder ? "Removing a quarter from " : "A quarter of ") + purchase.measure + " of " + purchase.name
    + (remainder ? " leaves " : " is ") + result + ".";
  if (intent === "explain") return { kind: "answer", clearProposal: false, message: explanation };
  return clarification(explanation + " To revise the pending purchase to that amount, say “Make it " + result + "”.");
}
