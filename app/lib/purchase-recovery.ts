import type { KitchenCommandResult } from "./kitchen-command-types";
import type { KitchenCommand } from "./kitchen-commands";
import type { KitchenState, PantryStock } from "./kitchen-types";
import type { PendingKitchenWrite } from "./kitchen-write-queue";
import { groupPantryBatches } from "./pantry-browser";
import { canonicalIngredient, formatMeasure, parseStockMeasure } from "./quantities";

type PurchaseCommand = Extract<KitchenCommand, { type: "RecordPurchase" }>;
type CountItem = Pick<PantryStock, "name" | "measure">;

export interface PurchaseRecovery {
  status: "pending" | "confirmed" | "review";
  commandId: string;
  replayed: boolean;
  items: (CountItem & { current: string | null })[];
}

type PurchaseReceipt = {
  type: "receipt";
  commandId: string;
  replayed: boolean;
  items: (CountItem & { counts: string })[];
};

export type PurchaseAttempt = PurchaseCommand | PurchaseReceipt;

/** Follow this tab's existing command. A receipt in the optimistic state is not proof of a save. */
export function purchaseInQueue(writes: PendingKitchenWrite[]): PurchaseCommand | null {
  for (const write of writes) {
    if (write.kind === "command" && write.command.type === "RecordPurchase") return write.command;
  }
  return null;
}

// These are recorded amounts, not amounts available to cook. Location, dates,
// other groceries and a change of display units do not alter a stock count.
function recordedCounts(pantry: PantryStock[]) {
  const groups = new Map(groupPantryBatches(pantry).map(group => [group.key, group]));
  return ({ name, measure }: CountItem) => {
    const bought = parseStockMeasure(name, measure);
    const group = groups.get(canonicalIngredient(name));
    if (!group) return { counts: "[]", current: bought ? formatMeasure(0, bought.unit) : null };
    const counts = group.batches.map(batch => [batch.id, parseStockMeasure(batch.name, batch.measure) ?? batch.measure.trim()] as const)
      .sort(([a], [b]) => a.localeCompare(b));
    const [total] = group.onHand;
    const current = !group.unknownCount && group.onHand.length === 1 && total.unit === bought?.unit
      ? formatMeasure(total.quantity, total.unit) : null;
    return { counts: JSON.stringify(counts), current };
  };
}

function matchingReceipt(command: PurchaseCommand, state: KitchenState) {
  const receipt = state.shoppingPurchases?.find(purchase => purchase.id === command.commandId);
  if (!receipt || receipt.week !== command.week || receipt.at !== command.occurredAt
    || receipt.items.length !== command.drafts.length || receipt.items.some(({ key, cycleId, pantry }, index) => {
      const draft = command.drafts[index];
      return key !== draft.key || cycleId !== draft.cycleId || pantry.id !== draft.pantryId
        || pantry.name !== draft.name || pantry.measure !== draft.measure.trim()
        || pantry.location !== draft.location || pantry.useBy !== (draft.useBy || undefined);
    })) return null;
  return receipt;
}

/** A reopened tab leaves its old draft in storage for any duplicated tab. Only
 * hide a single attempted purchase with an exact match in the saved kitchen. */
export function settledPurchaseDraft(writes: PendingKitchenWrite[] | undefined, saved: KitchenState | null | undefined) {
  const entry = writes?.[0];
  return Boolean(saved && writes?.length === 1 && entry?.kind === "command" && entry.attempted
    && entry.command.type === "RecordPurchase" && matchingReceipt(entry.command, saved));
}

/** Only a retry needs a recovery result. Normal saves already have a Shopping confirmation. */
export function recoveredPurchase(command: PurchaseCommand, result: KitchenCommandResult, retried: boolean): PurchaseReceipt | null {
  const state = result.document.state;
  if (!state || !(retried || result.replayed) || !result.applied || result.commandId !== command.commandId) return null;
  const receipt = matchingReceipt(command, state);
  if (!receipt) return null;
  const recorded = recordedCounts(state.pantry);
  return { type: "receipt", commandId: receipt.id, replayed: result.replayed,
    items: receipt.items.map(({ pantry }) => ({ name: pantry.name, measure: pantry.measure, counts: recorded(pantry).counts })) };
}

/** A replay proves only what happened then. Compare against a confirmed kitchen, never the local draft. */
export function purchaseRecoveryFor(attempt: PurchaseAttempt | null, saved: KitchenState | null): PurchaseRecovery | null {
  if (!attempt) return null;
  const { commandId } = attempt;
  const replayed = attempt.type === "receipt" && attempt.replayed;
  if (attempt.type === "RecordPurchase" || !saved) {
    const items = attempt.type === "RecordPurchase" ? attempt.drafts : attempt.items;
    return { status: "pending", commandId, replayed, items: items.map(({ name, measure }) => ({ name, measure, current: null })) };
  }
  const recorded = recordedCounts(saved.pantry);
  let changed = !saved.shoppingPurchases?.some(purchase => purchase.id === commandId);
  const items = attempt.items.map(({ name, measure, counts }) => {
    const latest = recorded({ name, measure });
    if (counts !== latest.counts) changed = true;
    return { name, measure, current: latest.current };
  });
  return { status: changed ? "review" : "confirmed", commandId, replayed, items };
}
