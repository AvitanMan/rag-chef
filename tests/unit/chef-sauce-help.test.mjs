import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "chef-sauce-help" });
const { sauceHelp } = await sources.import("app/lib/chef-sauce-help.ts");
after(() => sources.dispose());

const step = { number: 2, evidenceId: "S4", text: "Add the reserved cooking water, one tsp at a time, until it coats the back of a spoon." };

test("sauce guidance uses the source amount and asks about texture before recommending more", () => {
  const start = sauceHelp({ step, query: "My sauce is too thick." });
  assert.match(start.answer, /one tsp of reserved cooking water.*back of a spoon/i);
  const unclear = sauceHelp({ step, query: "More?" });
  assert.equal(unclear.answerStatus, "needs_clarification");
  assert.doesNotMatch(unclear.answer, /tsp|tablespoon/i);
  assert.deepEqual(unclear.evidenceIds, ["S4"]);
  const done = sauceHelp({ step, query: "Now the sauce coats the back of a spoon. Should I add more?" });
  assert.match(done.answer, /^Stop adding water/);
});

test("the cook's report doesn't establish how much water remains or how lightly the sauce coats", () => {
  const target = { ...step, text: "Stir in 1 tablespoon of reserved pasta water at a time until the sauce lightly coats the spoon." };
  const thick = sauceHelp({ step: target, query: "I added 4 tablespoons of reserved pasta water, and it’s still too thick." });
  assert.match(thick.answer, /added 4 tablespoons.*if .*enough .*left.*stir in 1 tablespoon.*check again/i);
  const coated = sauceHelp({ step: target, query: "It coats the spoon now. More?" });
  assert.match(coated.answer, /^Stop adding water.*check that the sauce lightly coats the spoon/i);
  assert.doesNotMatch(coated.answer, /reached|tablespoon/i);
});

test("sauce guidance requires a repeatable amount and a stop cue together in the selected step", () => {
  const query = "My sauce is too thick. What should I do?";
  assert.equal(sauceHelp({ query, step: null }), undefined);
  for (const text of [
    "Stir in 1 tablespoon of reserved water.",
    "Stir in reserved water until the sauce coats the spoon.",
    "Stir in 1 tablespoon of reserved water at a time.",
    "Do not stir in 1 tablespoon of reserved water at a time until the sauce coats the spoon.",
    "Stir in 1 tablespoon of reserved water at a time until the sauce coats the spoon. Use only half if salted.",
  ]) assert.equal(sauceHelp({ query, step: { ...step, text } }), undefined, text);
});

test("sauce guidance avoids contradictory, hypothetical and unrelated observations", () => {
  for (const query of [
    "It doesn't coat the spoon yet. More?", "If it coats the spoon, should I add more?",
    "It's too thin.", "My soup is too thick.", "I added cream and it's still too thick.",
    "I ran out of water but it's still too thick.", "It's still too thick. Should I use milk instead?",
  ]) assert.equal(sauceHelp({ query, step }), undefined, query);
});
