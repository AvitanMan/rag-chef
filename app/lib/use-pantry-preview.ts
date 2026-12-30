"use client";

import { useEffect, useRef, useState } from "react";
import type { useKitchen } from "./use-kitchen";

export type PreviewKitchen = Pick<ReturnType<typeof useKitchen>, "state" | "getRevision" | "refreshSavedKitchen" | "saveState">;

// Focus refreshes can invalidate an open preview. Also recheck at confirmation
// for editors on a different device, where no focus/storage event will arrive.
export function usePantryPreview(kitchen?: PreviewKitchen) {
  const [reviewed, setReviewed] = useState(kitchen?.state);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const changed = reviewed !== kitchen?.state;

  async function confirm(apply: () => void) {
    if (changed || pending.current) return;
    if (!kitchen) { apply(); return; }
    if (kitchen.saveState !== "saved") {
      setError("Change not applied. Your draft is kept. Check pending kitchen changes and try again.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setChecking(true);
    setError("");
    const revision = kitchen.getRevision();
    const saved = await kitchen.refreshSavedKitchen(controller.signal);
    if (controller.signal.aborted) return;
    pending.current = null;
    setChecking(false);
    if (revision !== kitchen.getRevision()) return;
    if (!saved || saved.revision !== revision) {
      setError("Could not check the saved kitchen. Your draft is kept. Try again.");
      return;
    }
    apply();
  }
  function review() {
    setReviewed(kitchen?.state);
    setError("");
  }
  return { changed, checking, error, confirm, review };
}
