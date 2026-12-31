"use client";

import { useEffect, useRef, useState } from "react";
import type { PurchaseRecovery } from "../lib/purchase-recovery";
import { Modal } from "./Modal";

const titles = {
  pending: "Purchase pending",
  confirmed: "Purchase confirmed",
  review: "Review pantry count",
};

function RecordedAmounts({ items }: Pick<PurchaseRecovery, "items">) {
  return <ul className="recorded-amounts">
    {items.map(({ name, measure, current }, index) => <li key={index}>
      <strong>{name}</strong>
      <span>Bought {measure || "an unknown amount"}</span>
      <span>{current ? <>Now in Pantry <strong>{current}</strong></> : "Check individual amounts in Pantry"}</span>
    </li>)}
  </ul>;
}

export function PurchaseStatus({ recovery, retry, dismiss, backupAvailable }: {
  recovery: PurchaseRecovery;
  retry?: () => void;
  dismiss: () => void;
  backupAvailable: boolean;
}) {
  const { status, items } = recovery;
  const [reviewing, setReviewing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const pending = status === "pending";
  const changed = status === "review";
  const [first] = items;
  const region = useRef<HTMLElement>(null);
  const checkingCount = pending && recovery.replayed;
  const needsAttention = pending && Boolean(retry);
  useEffect(() => {
    if (pending && !needsAttention) return;
    const frame = requestAnimationFrame(() => {
      if (!document.querySelector("dialog:modal") && !document.activeElement?.matches("input, textarea, select, [contenteditable]")) {
        region.current?.scrollIntoView({ block: "nearest" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [needsAttention, pending, status]);

  return <section ref={region} className={`purchase-status is-${status}`} aria-label="Purchase status">
    <div className="purchase-status-message">
      <div role="status" aria-atomic="true">
        <h2>{checkingCount ? "Checking pantry count" : titles[status]}</h2>
        {items.length === 1 && first
          ? <p><strong>{first.name}</strong> · {first.measure || "Amount unknown"} {pending && !checkingCount ? "awaiting confirmation" : "purchased"}
            {!pending && first.current && <> · Now in Pantry <strong>{first.current}</strong></>}</p>
          : <p>{items.length} items {pending && !checkingCount ? "awaiting confirmation" : "purchased"}</p>}
        {checkingCount ? <p>Purchase saved. {retry ? "Reconnect to check the latest count." : "Checking the latest count."}</p>
          : pending ? <p>{retry ? "Reconnect and retry this save." : "Checking the shared kitchen."} You don’t need to add the purchase again.</p>
          : changed ? <p>The purchase was saved. Pantry changed afterward. We kept the newer count.</p>
          : <p>Saved once in the shared kitchen.</p>}
        {pending && !backupAvailable && <p>Browser backup is unavailable. Keep this tab open until the save is confirmed.</p>}
      </div>
      {!changed && items.length > 1 && <details><summary>Purchase amounts</summary>
        {pending ? <ul>{items.map(({ name, measure }, index) => <li key={index}>{name} · {measure || "Amount unknown"}</li>)}</ul>
          : <RecordedAmounts items={items} />}
      </details>}
    </div>
    <div className="purchase-status-actions">
      {pending && retry && <button type="button" className="secondary-button" onClick={retry}>{checkingCount ? "Check again" : "Retry save"}</button>}
      {changed && <button ref={trigger} type="button" className="secondary-button" onClick={() => setReviewing(true)}>Review count</button>}
      {!pending && <button type="button" className="text-button" aria-label="Dismiss purchase status" onClick={dismiss}>Dismiss</button>}
    </div>
    {changed && reviewing && <Modal className="kitchen-modal-backdrop" label="Review pantry count"
      close={() => setReviewing(false)} initialFocus={close} returnFocus={trigger}>
      <section className="panel kitchen-modal purchase-count-review">
        <h2>Review pantry count</h2>
        <p>The receipt shows what you bought. Pantry shows the current total across batches.</p>
        <RecordedAmounts items={items} />
        <p>We kept the newer count. If it looks wrong, check the batches in Pantry.</p>
        <div className="modal-actions">
          <button ref={close} type="button" className="primary-button" onClick={() => setReviewing(false)}>Close review</button>
        </div>
      </section>
    </Modal>}
  </section>;
}
