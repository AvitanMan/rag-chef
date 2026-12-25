"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppSession } from "./app-session";
import type { View } from "./kitchen-navigation";
import { readPendingDinnerSave, PENDING_DINNER_SAVE_KEY, type DinnerReviewRequest, type PendingDinnerSave } from "./pending-dinner-save";
import type { useKitchen } from "./use-kitchen";

interface ReviewedDinnersOptions {
  kitchen: Pick<ReturnType<typeof useKitchen>, "applyEmptyDays" | "previewEmptyDays" | "refreshSavedKitchen" | "saveState">;
  view: View;
  week: string;
  setPlanningNotice: (notice: string) => void;
  setFocusDate: (date: string | null) => void;
}

// A reviewed save can outlive its dialog, the active week and even a page reload.
export function useReviewedDinners({ kitchen, view, week, setPlanningNotice, setFocusDate }: ReviewedDinnersOptions) {
  const { tab: privateTabStorage } = useAppSession();
  const [reviewFill, setReviewFill] = useState<DinnerReviewRequest | null>(null);
  const [pendingFill, setPendingFill] = useState<PendingDinnerSave | null>(null);
  const [fillSaving, setFillSaving] = useState(false);
  const [fillError, setFillError] = useState("");
  const [preferReviewedMains, setPreferReviewedMains] = useState(true);
  const [planningReasons, setPlanningReasons] = useState<Record<string, string>>({});
  const fillLocation = useRef({ view, week });
  useEffect(() => { fillLocation.current = { view, week }; }, [view, week]);

  const recoverPendingFill = useCallback(() => {
    setPendingFill(readPendingDinnerSave(privateTabStorage));
  }, [privateTabStorage]);
  const closeReview = useCallback(() => setReviewFill(null), []);

  function generatePlan() {
    setReviewFill({ week, preview: signal => kitchen.previewEmptyDays(week, preferReviewedMains, signal) });
  }

  async function submitReviewedDinners(attempt: PendingDinnerSave) {
    setPendingFill(attempt);
    setFillSaving(true);
    setFillError("");
    // Persist the exact approved request before sending. A tab reload may occur
    // after the kitchen commits but before this browser receives the receipt.
    let recoverableAfterReload = true;
    try { privateTabStorage.setItem(PENDING_DINNER_SAVE_KEY, JSON.stringify(attempt)); }
    catch { recoverableAfterReload = false; }
    try {
      const result = await kitchen.applyEmptyDays(attempt.request.review, attempt.request.commandId);
      setPendingFill(null);
      try { privateTabStorage.removeItem(PENDING_DINNER_SAVE_KEY); } catch { /* A retained receipt is safe to replay. */ }
      if (result.current) {
        const current = result.current.state?.meals;
        const matching = attempt.dinners.filter(meal => current?.[meal.date]?.id === meal.id);
        setPlanningReasons(result.current.revision === result.receiptRevision ? Object.fromEntries(matching.map(meal => [meal.id, meal.reason])) : {});
        if (fillLocation.current.view === "plan" && fillLocation.current.week === attempt.request.review.week) setFocusDate(matching[0]?.date ?? null);
        setPlanningNotice(matching.length === attempt.dinners.length
          ? `Saved ${matching.length} ${matching.length === 1 ? "dinner" : "dinners"} to the week plan.`
          : "Dinner save confirmed. The week also includes later edits.");
      } else setPlanningNotice(result.stale);
      return result;
    } catch (error) {
      setFillError(recoverableAfterReload ? "The dinner save is unconfirmed. Reconnect and retry to check the receipt."
        : "The dinner save is unconfirmed. Keep this tab open and retry when connected.");
      // Update an older local view even if the cook closes the dialog before retrying.
      void kitchen.refreshSavedKitchen();
      throw error;
    } finally { setFillSaving(false); }
  }

  function retrySave() {
    if (!pendingFill || fillSaving) return;
    void submitReviewedDinners(pendingFill).catch(() => { /* The recovery action remains available. */ });
  }

  return {
    reviewFill, closeReview, generatePlan, submitReviewedDinners, recoverPendingFill, retrySave,
    pendingFill, fillSaving, fillError, ready: kitchen.saveState === "saved" && !pendingFill,
    preferReviewedMains, setPreferReviewedMains, planningReasons, clearReasons: () => setPlanningReasons({}),
  };
}
