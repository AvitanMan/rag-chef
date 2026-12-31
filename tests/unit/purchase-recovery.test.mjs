import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createSourceLoader } from "../../tools/testing/load-source.mjs";

const sources = await createSourceLoader({ name: "purchase-recovery" });
after(sources.dispose);
const { purchaseInQueue, purchaseRecoveryFor, recoveredPurchase, settledPurchaseDraft } = await sources.import("app/lib/purchase-recovery.ts");
const { EMPTY_KITCHEN } = await sources.import("app/lib/kitchen-types.ts");

const week = "2026-11-23", at = week + "T12:00:00.000Z";
const original = { id: "original", name: "rice", measure: "0.2 kg" };
const bought = { id: "new", name: "rice", measure: "100 g" };
const key = week + ":rice", commandId = "purchase";
const command = { type: "RecordPurchase", commandId, expectedRevision: 1, week, today: week, occurredAt: at,
  drafts: [{ key, name: bought.name, measure: bought.measure, pantryId: bought.id }] };
const state = { ...EMPTY_KITCHEN, pantry: [original, bought],
  shoppingPurchases: [{ id: commandId, week, at, items: [{ key, pantry: bought }] }] };
const result = { commandId, applied: true, replayed: true, document: { revision: 2, state, updatedAt: at } };
const receipt = recoveredPurchase(command, result, true);

test("ordinary and unsuccessful commands produce no recovery confirmation", () => {
  assert.equal(purchaseInQueue([{ kind: "snapshot", state }]), null);
  assert.equal(purchaseRecoveryFor(null, state), null);
  assert.equal(recoveredPurchase(command, { ...result, replayed: false }, false), null);
  assert.equal(recoveredPurchase(command, { ...result, applied: false }, true), null);
  assert.equal(recoveredPurchase(command, { ...result, commandId: "other" }, true), null);
  const differentBatch = { ...command, drafts: [{ ...command.drafts[0], pantryId: "other" }] };
  assert.equal(recoveredPurchase(differentBatch, result, true), null);
  const firstCommitOnRetry = recoveredPurchase(command, { ...result, replayed: false }, true);
  assert.deepEqual(purchaseRecoveryFor(firstCommitOnRetry, state), { status: "confirmed", commandId, replayed: false,
    items: [{ name: "rice", measure: "100 g", current: "300 g" }] });
});

test("physical counts ignore location, order and equivalent units but distinguish cooked rice", () => {
  const pantry = [{ ...bought, measure: "0.1 kg", location: "freezer" }, { ...original, measure: "200 g" },
    { id: "other", name: "cooked rice", measure: "500 g" }];
  const recovered = purchaseRecoveryFor(receipt, { ...state, pantry });
  assert.equal(recovered.status, "confirmed");
  assert.equal(recovered.items[0].current, "300 g");
});

test("Undo, corrections to older stock and ambiguous amounts never reuse an old total", () => {
  for (const [pantry, current] of [
    [[original], "200 g"], [[{ ...original, measure: "80 g" }, bought], "180 g"],
    [[{ ...original, measure: "1 cup" }, bought], null], [[{ ...original, measure: "one bag" }, bought], null],
  ]) {
    const recovered = purchaseRecoveryFor(receipt, { ...state, pantry, shoppingPurchases: pantry.length === 1 ? [] : state.shoppingPurchases });
    assert.equal(recovered.status, "review");
    assert.equal(recovered.items[0].current, current);
  }
});

test("only a single attempted purchase matching a saved receipt can be hidden from recovery", () => {
  const entry = { kind: "command", attempted: true, command };
  assert.equal(settledPurchaseDraft([entry], state), true);
  assert.equal(settledPurchaseDraft([entry], EMPTY_KITCHEN), false);
  assert.equal(settledPurchaseDraft([entry, { kind: "snapshot", state }], state), false);
  assert.equal(settledPurchaseDraft([{ ...entry, attempted: false }], state), false);
  assert.equal(settledPurchaseDraft([{ ...entry, command: { ...command, drafts: [{ ...command.drafts[0], measure: "99 g" }] } }], state), false);
});
