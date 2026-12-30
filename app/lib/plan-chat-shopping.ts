import type { KitchenState } from "./kitchen-types";
import { unitAmountPattern } from "./measures";
import type { PlanChatAction } from "./plan-chat-actions";
import { canonicalIngredient, parseMeasure } from "./quantities";
import { shoppingForWeek } from "./shopping-purchases";

// A saved-list lookup must not discard a trailing condition, e.g. “how much
// rice should I buy without applying it?”.
const scenarioCue = /\b(?:if|whether|when|after|before|without|unless|once|assuming|suppose|imagine|counting|including|excluding|pending|draft|proposal|proposed|purchase|order)\b/i;
export const applyReviewedDraft = /\b(?:(?:if|when|suppose) (?:i|we) (?:also )?appl(?:y|ied)|after (?:applying|(?:i|we) appl(?:y|ied))|and (?:then )?appl(?:y|ied))\s+(?:(?:this|that|the|these|those|my|our) (?:proposed |pending |reviewed )?(?:purchase|proposal|draft|changes?)|it|them|(?:this|that)(?=[,.?!]|$| and\b))\b/i;
const excludeReviewedPurchase = /\b(?:(?:if|when|suppose) (?:i|we) skip|without applying|(?:don't|do not|won't|will not) apply)\s+(?:(?:(?:this|that|the|our|my) )?(?:(?:pending|proposed|reviewed) )?(?:purchase|order|draft|proposal)|it)\b/;

// Match the item in the delivery clause. The shopping question that follows
// can name a different ingredient.
function deliveryScope(wording: string) {
  const bag = /\b(?:missing from|out of) (?:the|my|our) bag\b/.exec(wording);
  if (bag) {
    const subject = wording.slice(0, bag.index).trimEnd();
    return /\b(?:purchased_item (?:is|was|were)(?: left)?|purchased_item (?:but |and )?left it|left (?:the )?purchased_item)$/.test(subject)
      ? "exclude" : "unsupported";
  }
  const late = /\b(?:(?:will |might |may |could )?arrives?|(?:won't|will not) arrive until) (?:the day )?after (?:(?:the|both|our|two) )*(?:dinners?|meals?)\b/.exec(wording);
  if (late) return /\bpurchased_item $/.test(wording.slice(0, late.index)) ? "exclude" : "unsupported";
}

function markPurchasedItem(message: string, name: string) {
  const item = name.toLowerCase().replaceAll("’", "'").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const namedItem = new RegExp("(?<![\\p{L}\\p{N}])" + item + "(?![\\p{L}\\p{N}])", "gu");
  return message.trim().replaceAll("’", "'").toLowerCase().replace(namedItem, "purchased_item");
}

const deliveryVerb = /\b(?:deliver(?:s|ed|y)?|arriv(?:e[ds]?|ing)|receive[ds]?|(?:i|we) (?:only |just )?(?:get|got))\b/;
const deliveryAmount = new RegExp("(?<![\\w./-])" + unitAmountPattern + "\\b", "gi");

// Keep the target attached to the delivery clause. In “30 g of lentils
// arrived, how much rice do I need?” the rice is not the delivery.
function deliveryPhrase(clause: string) {
  const text = clause.replace(/\b(?:only|just|actually|the|my|our|that|this|full|pending|proposed|reviewed) /g, "")
    .replace(/ (?:instead of|rather than) measured(?: purchased_item)?$/, "");
  if (/^compare no delivery,? measured,? (?:and |or )?measured$/.test(text) || text === "no delivery") return true;
  const passive = /^(.+?) (?:(?:is|are|was|were|gets?|got|will be) )?(?:delivered|received|arrive[ds]?)$/.exec(text);
  const active = /^(?:(?:shop|store|they|i|we) )?(?:deliver(?:s|ed)?|receive[ds]?|get|got) (.+)$/.exec(text);
  const amount = passive?.[1] ?? active?.[1] ?? /^(?:purchased_item )?delivery (?:is |was |of )?(.+)$/.exec(text)?.[1];
  if (!amount) return false;
  if (amount === "no purchased_item" || (clause.includes("full ") && /^(?:purchased_item )?(?:purchase|order)$/.test(amount))) return true;
  const [delivered, ...references] = amount.split(/ (?:out of|of) /);
  return /^(?:nothing|none|measured(?: purchased_item)?)$/.test(delivered) && references.every(reference =>
    /^(?:(?:measured )?purchased_item(?: purchase| order)?|measured(?: purchase| order)?|it|purchase|order)$/.test(reference));
}

export function pendingDelivery(message: string, actions: PlanChatAction[]) {
  const purchases = actions.filter(action => action.kind === "purchase");
  const query = message.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  if (!purchases.length || !/[?]|\b(?:what|how|if|suppose|compare|would we|would i)\b/i.test(message)) return;
  const clause = /^compare no delivery\b/.test(query) ? query
    : query.split(/[,!?;]|\.(?!\d)|\b(?:if|how|what|when|suppose)\b/).find(part => deliveryVerb.test(part));
  if (!clause) return;
  const measures: string[] = [];
  const wording = clause.replace(deliveryAmount, measure => { measures.push(measure); return "measured"; });
  if (!measures.length && !/\b(?:part|partial|some|only|just|none|nothing|full|no)\b/.test(wording)) return;
  const named = purchases.filter(action => markPurchasedItem(wording, action.name).includes("purchased_item"));
  const matches = named.length ? named : purchases;
  if (matches.length !== 1) return { problem: "Which ingredient should I compare? Include its name and the amount delivered." };
  const purchase = matches[0];
  const problem = "How much of the pending " + purchase.name + " purchase would arrive in time for the dinners?";
  const full = parseMeasure(purchase.measure);
  if (!full?.quantity || !deliveryPhrase(markPurchasedItem(wording, purchase.name))
    || /\b(?:skip|remove|resize|move|change|cancel|make|missing)\b/.test(query)) return { problem };
  // A second amount can specify the original purchase, e.g. “30 g of 75 g”.
  let partial: string | undefined;
  for (const measure of measures) {
    const parsed = parseMeasure(measure);
    if (!parsed || parsed.dimension !== full.dimension || parsed.quantity > full.quantity) return { problem };
    if (parsed.quantity === 0 || parsed.quantity === full.quantity) continue;
    if (partial) return { problem };
    partial = measure;
  }
  return { purchase, partial };
}

export function pendingPurchaseShoppingScope(message: string, name: string): "include" | "exclude" | "both" | "unsupported" | undefined {
  const wording = markPurchasedItem(message, name);
  // Keep the item attached to delivery problems, but treat “the rice purchase”
  // like “the purchase” in explicit apply/skip comparisons.
  const query = wording.replace(/\bpurchased_item (?=purchase\b|order\b|draft\b|receipt\b)/g, "");
  const shopping = /\b(?:how (?:much|many)|what (?:amount|quantity))\b[^.!?]*\b(?:buy|need|left|short|list|pick up|shop)\b/.test(query)
    || /\bwhat (?:purchased_item )?(?:shortage|shortfall) (?:should|do) (?:i|we) plan for\b/.test(query)
    || /\b(?:shopping|grocery) list\b|\bwhat (?:else )?(?:would|will|do|should) (?:i|we) (?:still )?(?:need to |have to )?(?:buy|pick up|shop for)\b/.test(query);
  if (!shopping || !/\b(?:what|which|how|show|tell|compare)\b/.test(query)) return;
  const delivery = deliveryScope(wording);
  if (!delivery && !scenarioCue.test(query)) return;
  // Existing planning comparisons also handle compound requests such as
  // applying the purchase and resizing Friday's dinner.
  if (/\b(?:move[d]?|reschedul(?:e|ed)|swap(?:ped)?|switch(?:ed)?|resiz(?:e|ed))\b|\b(?:ma(?:ke|de)|chang(?:e|ed))\s+(?:(?:the |our )?(?:dinner|meal)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tonight|tomorrow)|it (?:for|to)|\d{4}-\d{2}-\d{2})\b/.test(query)) return;
  if (/\b(?:remove|delete|drop|cancel|replace|add|mark)\b[^.!?,]*\b(?:meal|dinner|servings?|portions?)\b/.test(query)) return "unsupported";
  if (delivery === "unsupported" || /\bcoupon\b/.test(query)) return "unsupported";
  const accepted = /\b(?:(?:once|when|if|after) (?:i|we) (?:accept|approve)|after (?:accepting|approving)) (?:the|my|our|this|that) (?:receipt|purchase)\b/.test(query);
  if (!accepted && /\b(?:accept|approve) (?:the|my|our|this|that) [^,.!?]+ (?:receipt|purchase)\b/.test(query)) return "unsupported";
  const purchaseReference = delivery || accepted
    || /\b(?:purchase|order|draft|proposal|pending|proposed|bag|it|them)\b|\b(?:this|that)(?=[,.?!]|$| purchased_item\b)/.test(query);
  if (!purchaseReference) return "unsupported";
  if (/\b(?:whether|either|or|might|may|could arrive|maybe|unsure|undecided|deciding|not sure|on the fence|up in the air|with and without|(?:don't|not|never) skip|without skipping)\b/.test(query)) return "both";
  const exclude = delivery === "exclude" || excludeReviewedPurchase.test(query);
  const preceding = query.match(/^(.*?)\s+after that[.!?]*$/)?.[1];
  const include = accepted || applyReviewedDraft.test(query) || Boolean(preceding && !scenarioCue.test(preceding) && !/[.!?]/.test(preceding));
  if (exclude !== include) return exclude ? "exclude" : "include";
  return "both";
}

export function uncheckedShoppingSummary(state: KitchenState, week: string, today: string) {
  return shoppingForWeek(state, week, today).filter(row => !state.shoppingChecked[row.key]).map(row =>
    row.name + " " + row.measure + (row.needsReview ? " (review amount)" : "")).join(", ") || "nothing left unchecked";
}

export function savedShoppingQuestion(message: string) {
  const query = message.trim().toLowerCase().replace(/[.!?]+$/, "");
  if (scenarioCue.test(query)) return;
  const all = /^(?:show (?:me )?(?:the |my |our )?(?:grocery|shopping) list|what (?:else )?(?:do (?:i|we) (?:still )?need to (?:buy|shop for)|(?:is|’s|'s) (?:on|missing from) (?:the |my |our )?shopping list))(?: (?:this|for the) week)?$/.test(query);
  const ingredient = /^(?:why (?:do (?:i|we) (?:still )?need|(?:is|are) (.+?) on (?:the |my |our )?(?:grocery|shopping) list)|how much (.+?) (?:do (?:i|we) (?:still )?need (?:to buy|for (?:the|this) week)|should (?:i|we) buy))(?: (?:more |another )?(.+?))?$/.exec(query);
  if (all) return { all: true as const };
  const name = ingredient && (ingredient[1] ?? ingredient[2] ?? ingredient[3]);
  if (name) return { all: false as const, name: name.replace(/^more /i, "") };
}

export function directShortageQuestion(message: string) {
  const question = savedShoppingQuestion(message);
  // Only a single ingredient in the saved week can bypass recipe interpretation.
  if (!question || question.all || !/^[\p{L}\p{N} '-]{1,80}$/u.test(question.name)
    || /\b(?:and|or|if|when|after|before|draft|proposal|apply|applied|would|for|instead)\b/i.test(question.name)) return;
  return question;
}

export function savedShoppingAnswer(input: { state: KitchenState; week: string; today: string },
  question: NonNullable<ReturnType<typeof savedShoppingQuestion>>) {
  const rows = shoppingForWeek(input.state, input.week, input.today);
  const matching = question.all ? rows : rows.filter(row => canonicalIngredient(row.name) === canonicalIngredient(question.name));
  if (!matching.length) return question.all ? "The saved dinners have no shopping rows for this week." : "There is no " + question.name + " row on this week’s saved shopping list.";
  return matching.map(row => {
    const notes = row.notes.length ? "\n" + row.notes.join("\n") : "";
    const status = input.state.shoppingChecked[row.key] ? " marked Bought on Shopping" : " to buy";
    return row.name + ": " + row.measure + status + (row.needsReview ? " · review amount" : "") + ". The saved dinners need " + row.requiredMeasure
      + (row.pantryMeasure ? ", with " + row.pantryMeasure + " covered by pantry stock." : ".") + notes;
  }).join("\n");
}
