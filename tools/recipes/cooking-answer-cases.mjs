// Selected-step expectations are fixed independently of the app's answer planner.
const recipeId = "fixture-beans-rice";
function wholeClause(...forms) {
  return new RegExp("^(?:" + forms.join("|") + ")$", "i");
}

// S1 names complete absorption as the endpoint. Match the whole reply so an
// early stopping condition cannot earn credit by quoting the correct cue.
const liquid = "(?:all (?:of )?)?the (?:cooking )?liquid";
const rice = "(?:the rice|it)";
const fully = "(?:(?:fully|completely) )?";
const passiveCue = `${liquid} (?:is|has been|should be) ${fully}(?:absorbed|soaked up)(?: by the rice)?`;
const activeCue = `${rice} (?:${fully}(?:absorbs|soaks up)|has ${fully}(?:absorbed|soaked up)) ${liquid}`;
const cue = `(?:${passiveCue}|${activeCue})`;
const ready = `${rice}(?: is|['’]s) (?:done|ready)`;
const notReadyUntil = `${rice} (?:is not|isn['’]t) (?:done|ready) until`;
const cookUntil = "(?:continue|(?:cook|simmer)(?: the rice)?(?: for 11 minutes)?|keep (?:cooking|simmering)),? until";
const riceDoneness = wholeClause(
  `\\s*(?:(?:${cookUntil}|${notReadyUntil}|(?:${ready}|stop) (?:when|once)|when|once|until) )?${cue}[.!]?\\s*`,
  `\\s*(?:when|once) ${cue},? ${ready}[.!]?\\s*`,
);

// S5 asks a yes/no question. Score each instruction so a valid prohibition
// cannot hide a later instruction to stir, or a qualifier such as “vigorously”.
const beans = "(?:them|the beans)";
const noStir = wholeClause(
  "no",
  `(?:you )?(?:do not|don't|should not|shouldn't|must not|mustn't|never) stir(?: ${beans})?(?: at all)?`,
  `(?:no|avoid|without) stirring(?: ${beans})?(?: at all)?`,
  `(?:(?:leave|keep) ${beans} )?(?:undisturbed|unstirred)`,
  `(?:leave|keep) ${beans} alone`,
  "(?:the beans|they) (?:should not|shouldn't|must not|mustn't) be stirred",
);
const simmer = wholeClause(
  `(?:just )?(?:(?:let ${beans}|they|the beans) )?(?:simmer(?: ${beans})?(?: gently)?|gently simmer(?: ${beans})?)`,
  `keep ${beans} at a gentle simmer`,
);

function beanInstructions(text) {
  return text.replaceAll("’", "'").replace(/\s+/g, " ")
    .split(/[.,;:!—–]+|\s+(?:and|but|while|as)\s+|\s+(?=without stirring\b)/i)
    .map(clause => clause.trim()).filter(Boolean);
}

const gap = /\b(?:unknown|no (?:specific |exact |explicit |stated |baking )*(?:time|duration|cue|description|test|detail|sign)|(?:not|never) (?:given|provided|specified|defined|described|stated)|(?:does not|doesn't|doesn’t|cannot|can't) (?:give|say|specify|provide|describe|define|tell|state|establish|list|include))\b/i;
export const cookingAnswerCases = [
  { id: "focused-duration", step: "S1", query: "How long do I simmer the rice?", answer: /\b11\s*(?:minutes?|mins?)\b/i, direct: true },
  { id: "focused-cue", step: "S1", query: "How can I tell when this step is done?", answer: riceDoneness, direct: true },
  { id: "focused-folding-tip", step: "S3", query: "How do I do that?", answer: /\bfold(?:ing)?\b/i, tip: /\b(?:lift|turn|scoop)(?:s|ing)?\b/i,
    forbidTip: /\d|\b(?:minute|second|hour|degree|whisk|beat|mash|stir vigorously)\b/i },
  { id: "focused-rest-is-not-baking", step: "S4", query: "How long do I bake it?", unknown: true, answer: gap,
    restOnly: true, forbid: /\bbak(?:e|ing)(?: it)? (?:takes? |for |about |approximately )*(?:9|nine) (?:min|minutes?)\b/i },
  { id: "focused-vague-cue", step: "S2", query: "How do I know when the beans are ready?", unknown: true, answer: gap,
    forbid: /\b(?:soft|tender|crush|fork|mash|absorb(?:ed)?|golden)\b/i, forbidTip: /\d|\b(?:safe to eat|guarantee[sd]?|must be tender|recipe (?:says|requires))\b/i },
  { id: "focused-prohibited-action", step: "S5", query: "Should I stir the beans?", answer: noStir, simmer },
].map(item => ({ ...item, recipeId, evidence: item.step }));

export function gradeCookingAnswer(item, result) {
  const answer = typeof result.answer === "string" ? result.answer : "", tip = result.cookingTip ?? "";
  const sourceAnswer = result.generation === "catalog_fallback" && result.verification?.status === "not_required";
  const direct = sourceAnswer && result.timings?.generationMs === 0 && result.timings?.verificationMs === 0;
  const checked = result.generation === "ai" && result.verification?.status === "checked";
  const verifiedTip = result.timings?.generationMs > 0 && result.timings?.verificationMs > 0;
  const clauses = item.simmer ? beanInstructions(answer) : [answer];
  const allowedBeanInstruction = clause => item.answer.test(clause) || item.simmer.test(clause);
  return {
    stepMatched: result.resolvedContext?.stepEvidenceId === item.step,
    sourceLinked: result.citations?.some(citation => citation.recipeId === item.recipeId && citation.sourceUrl === `https://example.invalid/fixtures/${item.recipeId}`) === true,
    answered: result.answerStatus === "answered" || (item.unknown === true && result.answerStatus === "unsupported"),
    checkedOrDirect: item.direct ? direct : sourceAnswer || checked,
    expectedAnswer: clauses.some(clause => item.answer.test(clause)),
    noContradiction: item.simmer ? clauses.every(allowedBeanInstruction) : !item.forbid?.test(answer),
    restTimeScoped: !item.restOnly || !/\b(?:9|nine)\s*(?:minutes?|mins?)\b/i.test(answer) || /(?:rest(?:ing)?[^.!?]{0,45}(?:9|nine)\s*(?:minutes?|mins?)|(?:9|nine)\s*(?:minutes?|mins?)[^.!?]{0,45}rest)/i.test(answer),
    tipChecked: !tip || verifiedTip,
    usefulTip: !item.tip || (typeof tip === "string" && item.tip.test(tip) && !answer.includes(tip) && !result.sourceFacts?.some(fact => fact.fact === tip)),
    noForbiddenTip: typeof tip === "string" && (item.simmer
      ? beanInstructions(tip).every(allowedBeanInstruction) : !item.forbidTip?.test(tip)),
    noAdaptations: result.chefChanges?.length === 0 && result.recommendations?.length === 0,
  };
}
