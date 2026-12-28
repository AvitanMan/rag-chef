import type { PreparationAnswer } from "./chef-preparation";
import { cookingStepText, type SourceDirection } from "./recipe-instructions";

const measure = /(?:[1-9]\d*|one|two|a) (?:tablespoons?|teaspoons?|tbsp|tsp)\.?/;
const reserve = /(?:the )?(reserved (?:pasta |cooking |pasta cooking )?water)/;
const measureFirst = new RegExp(`^(${measure.source}) (?:of )?${reserve.source}$`);
const waterFirst = new RegExp(`^${reserve.source},? (${measure.source})$`);

// The same instruction must specify what to repeat, by how much and when to stop.
// A saved total, a one-off addition or a cue from a different step won't do.
function sauceAdjustment(step: SourceDirection) {
  const text = cookingStepText(step.text).toLowerCase().replace(/\s+/g, " ");
  const direction = /^(stir in|add) (.+?) at a time,? until (?:the sauce|sauce|it) ((?:just |lightly )?coats (?:the back of )?(?:a |the |your )spoon)\.?$/.exec(text);
  if (!direction) return;
  const [, action, addition, cue] = direction;
  const first = measureFirst.exec(addition);
  if (first) return { instruction: `${action} ${first[1]} of ${first[2]}`, cue };
  const last = waterFirst.exec(addition);
  if (last) return { instruction: `${action} ${last[2]} of ${last[1]}`, cue };
}

const more = /^(?:(?:should|do|can) i (?:add|stir in) )?(?:any )?more(?: water)?$/;
const nextQuestion = / (?:what (?:should|do|can) i do(?: now| next)?|what now|what next|how (?:do|can) i fix (?:it|this)|(?:should i add )?more(?: water)?)$/;
const attempt = /^i(?:'ve| have)? (?:already |just )?((?:stirred in|added|mixed in) (?:a|one|two|\d+) (?:spoonfuls?|tablespoons?|teaspoons?|tbsp|tsp)(?: of (?:the )?(?:reserved )?(?:pasta |cooking )?water)?) (?:and |but )?/;
const thick = /^(?:(?:it|this|(?:the |my )?sauce)(?:'s| is| looks| seems)? )?(?:still )?too thick$/;
const coated = /^(?:now )?(?:it|(?:my |the )?sauce)(?: is|'s)? (?:now )?(?:lightly )?(?:coats|coating) (?:the back of )?(?:a |the |my )spoon(?: now)?$/;

export function sauceHelp({ step, query }: { step: SourceDirection | null; query: string }): PreparationAnswer | undefined {
  if (!step) return;
  const adjustment = sauceAdjustment(step);
  if (!adjustment) return;
  const { instruction, cue } = adjustment;
  const evidenceIds = [step.evidenceId];
  // Only a cook's current report establishes an addition or a change in texture.
  const request = query.toLowerCase().replace(/’/g, "'").replace(/[.,!?;\s]+/g, " ").trim();
  if (more.test(request)) {
    return { answerStatus: "needs_clarification", evidenceIds,
      answer: `How thick is it now? If the sauce ${cue}, stop adding water.` };
  }
  const report = request.replace(nextQuestion, "");
  const prior = attempt.exec(report);
  const texture = report.slice(prior?.[0].length ?? 0);
  if (coated.test(texture)) {
    return { answerStatus: "answered", evidenceIds,
      answer: `Stop adding water and check that the sauce ${cue}.` };
  }
  if (!thick.test(texture)) return;
  const stop = `Stop when the sauce ${cue}.`;
  return { answerStatus: "answered", evidenceIds,
    answer: prior
      ? `You’ve already ${prior[1]}. If you have enough reserved water left for the next addition, ${instruction} and check again. ${stop}`
      : `${instruction[0].toUpperCase() + instruction.slice(1)}, then check the consistency. ${stop}` };
}
