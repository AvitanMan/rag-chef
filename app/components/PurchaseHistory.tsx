"use client";

import type { KitchenCommandSender } from "../lib/kitchen-commands";
import type { KitchenState, ShoppingPurchase } from "../lib/kitchen-types";
import { purchaseUndoProblem } from "../lib/shopping-purchases";

export function PurchaseHistory({ state, purchases, command }: {
  state: KitchenState;
  purchases: ShoppingPurchase[];
  command: KitchenCommandSender;
}) {
  if (!purchases.length) return null;
  return <details className="purchase-history">
    <summary>Pantry additions ({purchases.length})</summary>
    {purchases.slice().reverse().map((purchase) => {
      const problem = purchaseUndoProblem(state, purchase);
      return <div className="purchase-history-row" key={purchase.id}>
        <strong>Added to pantry: {purchase.items.map((item) => `${item.pantry.name} ${item.pantry.measure || "(amount unknown)"}`).join(", ")}</strong>
        <button className="text-button" disabled={Boolean(problem)} onClick={() => command({ type: "UndoPurchase", purchaseId: purchase.id })}>Undo pantry additions</button>
        {problem && <small>{problem}</small>}
      </div>;
    })}
  </details>;
}
