import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "plan-chat-thread" });
after(sources.dispose);
const { answeredTurn, parseThread } = await sources.import("app/lib/plan-chat-thread");

const week = "2026-11-23";
const rice = { kind: "purchase", name: "rice", measure: "100 g" };
const correction = { id: "correction", text: "Make that 75 g" };
const proposal = {
  review: { week, digest: "original", expectedRevision: 3, actions: [rice] },
  changes: ["Record 100 g of rice."], shopping: [],
};
const saved = {
  messages: [{ role: "assistant", content: "Review your purchase." }],
  proposal: { ...proposal, commandId: "saved-id" },
};
const noNewCommand = () => assert.fail("Unexpected new command ID");

test("restoring a conversation drops an invalid or out-of-week proposal but keeps its messages", () => {
  const raw = JSON.stringify({ ...saved, pending: true });
  assert.deepEqual(parseThread(raw, week), { ...saved, pending: true });
  assert.deepEqual(parseThread(raw, "2026-11-30"), { messages: saved.messages });
  const invalid = { ...saved, proposal: { ...saved.proposal, shopping: [null] } };
  assert.deepEqual(parseThread(JSON.stringify(invalid), week), { messages: saved.messages });
});

test("refresh reuses the command and history only while the digest matches", () => {
  const reply = digest => ({
    kind: "proposal", context: {}, message: "Updated shopping preview.",
    proposal: { ...proposal, review: { ...proposal.review, digest, expectedRevision: 4 } },
  });
  const same = answeredTurn(saved, "", true, reply("original"), noNewCommand);
  assert.equal(same.approvedDigest, "original");
  assert.equal(same.thread.proposal.review.expectedRevision, 4);
  assert.equal(same.thread.proposal.commandId, "saved-id");
  assert.deepEqual(same.thread.messages, saved.messages);

  const changed = answeredTurn(saved, "", true, reply("updated"), () => "new-id");
  assert.equal(changed.approvedDigest, "updated");
  assert.equal(changed.thread.proposal.commandId, "new-id");
  assert.deepEqual(changed.thread.messages, [...saved.messages, { role: "assistant", content: "Updated shopping preview." }]);
});

test("shopping answers preserve purchase approval and only a revised amount needs a new command", () => {
  const question = "How much do I need without that purchase?";
  const answer = { kind: "answer", context: {}, message: "To buy without applying the purchase: rice 100 g." };
  for (const awaitingCorrection of [undefined, true]) {
    const { thread, approvedDigest } = answeredTurn({ ...saved, awaitingCorrection }, question, false, answer, noNewCommand);
    assert.deepEqual(thread.proposal, saved.proposal);
    assert.equal(thread.awaitingCorrection, awaitingCorrection);
    assert.equal(approvedDigest, undefined);
  }

  const review = { ...proposal.review, actions: [{ ...rice, measure: "75 g" }], digest: "revised" };
  const revised = { kind: "proposal", context: {}, message: "Review the purchase.",
    proposal: { review, changes: ["Record 75 g of rice."], shopping: [] } };
  const next = answeredTurn(saved, correction.text, false, revised, () => "revised-id");
  assert.equal(next.approvedDigest, "revised");
  assert.equal(next.thread.proposal.commandId, "revised-id");
  const repeated = answeredTurn(next.thread, correction.text, false, revised, noNewCommand);
  assert.deepEqual(repeated.thread.proposal, next.thread.proposal);
});

test("a side question and its retry both leave the earlier correction unanswered", () => {
  const question = { id: "question", text: "How much rice do I have?" };
  const reply = { kind: "answer", context: {}, message: "You have 300 g of rice." };
  for (const pending of [{ unanswered: correction }, { interruptedCorrection: correction, unanswered: question }]) {
    const { thread, approvedDigest } = answeredTurn({ ...saved, ...pending }, question.text, false, reply, noNewCommand);
    assert.deepEqual(thread.unanswered, correction);
    assert.deepEqual(thread.proposal, saved.proposal);
    assert.equal(approvedDigest, undefined);
    assert.deepEqual(thread.messages.slice(-2), [{ role: "user", content: question.text }, { role: "assistant", content: reply.message }]);
  }
});

test("appending an action cannot supersede a missed correction to the original purchase", () => {
  const actions = [{ measure: "100 g", name: "rice", kind: "purchase" }, { kind: "pantry_add", name: "salt", measure: "10 g" }];
  const reply = { kind: "proposal", context: {}, message: "Added salt.",
    proposal: { ...proposal, review: { ...proposal.review, digest: "with-salt", actions } } };
  const { thread, approvedDigest } = answeredTurn({ ...saved, unanswered: correction }, "Also add 10 g of salt", false, reply, noNewCommand);
  assert.deepEqual(thread.proposal, saved.proposal);
  assert.deepEqual(thread.unanswered, correction);
  assert.equal(approvedDigest, undefined);
  assert.match(thread.messages.at(-1).content, /earlier message is still waiting/);
});
