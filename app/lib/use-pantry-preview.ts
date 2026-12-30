"use client";

import { useEffect, useRef, useState } from "react";
import type { useKitchen } from "./use-kitchen";

export type PreviewKitchen = Pick<ReturnType<typeof useKitchen>, "state" | "isCurrent" | "getRevision" | "refreshSavedKitchen" | "saveState">;

// An acknowledged local command can recreate the same optimistic kitchen.
export function previewChanged(reviewed?: PreviewKitchen["state"], current?: PreviewKitchen["state"]) {
  return reviewed !== current && JSON.stringify(reviewed) !== JSON.stringify(current);
}

// Focus refreshes can invalidate an open preview. Also recheck at confirmation
// for editors on a different device, where no focus/storage event will arrive.
export function usePantryPreview(kitchen?: PreviewKitchen, { active = true, finishOnNavigate = false } = {}) {
  const [reviewed, setReviewed] = useState(kitchen?.state);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    if (!finishOnNavigate) pending.current?.abort();
  }, [finishOnNavigate]);
  const changed = active && previewChanged(reviewed, kitchen?.state);
  const saving = kitchen?.saveState === "pending" || kitchen?.saveState === "saving";

  async function confirm(apply: () => void) {
    if (changed || saving || pending.current) return;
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
    if (revision !== kitchen.getRevision() || !kitchen.isCurrent(kitchen.state)) return;
    if (!saved || saved.revision !== revision) {
      setError("Could not check the saved kitchen. Your draft is kept. Try again.");
      return;
    }
    apply();
  }
  function review() {
    // Canceling an inline review need not unmount the field.
    pending.current?.abort();
    pending.current = null;
    setChecking(false);
    setReviewed(kitchen?.state);
    setError("");
  }
  return { changed, saving, checking, error, confirm, review };
}
