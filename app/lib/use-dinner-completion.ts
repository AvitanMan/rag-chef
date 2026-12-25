"use client";

import { useCallback, useEffect, useState } from "react";
import { canCompleteCookingSession, plannedDinnerFingerprint, type CookingSession } from "./cooking-session";
import type { KitchenCommand } from "./kitchen-commands";
import type { KitchenState, PlannedMeal } from "./kitchen-types";
import { dinnerCompletionPreview } from "./pantry-browser";

type DeductionChoice = "keep" | "changed" | { batches: string };
type CompletionReview = { kind: "standalone" } | {
  kind: "planned";
  date: string;
  mealId: string;
  fingerprint: string;
  choice: DeductionChoice;
  error: string;
  pending: { preview: ReturnType<typeof dinnerCompletionPreview>; sessionId?: string } | null;
};

interface DinnerCompletionOptions {
  meals: KitchenState["meals"];
  pantry: KitchenState["pantry"];
  today: string;
  revision: number;
  recoverable: boolean;
  dispatch: (command: KitchenCommand) => boolean;
}

export function useDinnerCompletion({ meals, pantry, today, revision, recoverable, dispatch }: DinnerCompletionOptions) {
  const [review, setReview] = useState<CompletionReview | null>(null);
  const planned = review?.kind === "planned" ? review : null;
  const current = planned && meals[planned.date];
  const matches = Boolean(planned && current?.id === planned.mealId && plannedDinnerFingerprint(current) === planned.fingerprint);
  const completedMeal = planned?.pending && matches && current?.status === "cooked" && recoverable ? current : null;

  const reset = useCallback(() => setReview(null), []);

  function begin(meal: PlannedMeal) {
    setReview({
      kind: "planned", date: meal.date, mealId: meal.id, fingerprint: plannedDinnerFingerprint(meal),
      choice: "keep", error: "", pending: null,
    });
  }

  function cancel() {
    if (planned?.pending) return false;
    reset();
    return true;
  }

  useEffect(() => {
    if (!planned?.pending || matches) return;
    const timer = window.setTimeout(() => {
      setReview(previous => previous === planned ? { ...planned, pending: null } : previous);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [planned, matches]);

  // Read the session after useCookingProgress has registered our reset callback.
  function plannedReview(cooking: boolean, session: CookingSession | null) {
    const meal = current ?? session?.plannedMeal;
    if (!planned || !meal) return null;
    const valid = Boolean(matches && current?.status === "planned"
      && (!cooking || session && canCompleteCookingSession(session, current)));
    const preview = planned.pending?.preview ?? dinnerCompletionPreview(meal, pantry, today);
    const batches = JSON.stringify(preview.deductions);
    const deduct = typeof planned.choice === "object" && planned.choice.batches === batches;
    // Returning to the same rows after a change still requires a fresh decision.
    if (typeof planned.choice === "object" && !deduct) setReview({ ...planned, choice: "changed" });
    const deductionsChanged = planned.choice === "changed";

    return {
      meal, preview, valid, deduct, deductionsChanged, pending: Boolean(planned.pending), error: planned.error,
      setDeduct(value: boolean) {
        setReview({ ...planned, choice: value ? { batches } : "keep", error: "" });
      },
      confirm() {
        if (!valid || planned.pending || deductionsChanged) return;
        // A refresh can advance the store after this review rendered and before the click.
        const accepted = dispatch({
          type: "CompleteDinner", commandId: crypto.randomUUID(), expectedRevision: revision,
          date: planned.date, expectedMealId: planned.mealId, expectedFingerprint: planned.fingerprint,
          deductStock: deduct, occurredAt: new Date().toISOString(), today,
        });
        if (!accepted) {
          setReview({ ...planned, error: "Dinner was not completed. Your choices are kept. Resolve pending kitchen changes and try again." });
          return;
        }
        setReview({ ...planned, error: "", pending: { preview, sessionId: cooking ? session?.id : undefined } });
      },
    };
  }

  return {
    kind: review?.kind, begin, beginStandalone: () => setReview({ kind: "standalone" }), plannedReview,
    cancel, reset, completedMeal, pendingSessionId: planned?.pending?.sessionId,
  };
}
