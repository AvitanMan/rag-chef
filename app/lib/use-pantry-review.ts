"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PantryStock, PlannedMeal } from "./kitchen-types";
import { pantryReviewTasks } from "./pantry-review";

type ReviewMode = "attention" | "amounts";
type ReviewPass = { mode: ReviewMode; ids: string[]; index: number };

interface PantryReviewOptions {
  pantry: PantryStock[];
  meals: PlannedMeal[];
  week: string;
  today: string;
  heading: RefObject<HTMLHeadingElement | null>;
  openEditor: (stock: PantryStock) => void;
  dismissEditor: () => void;
  setNotice: (message: string) => void;
}

export function usePantryReview({ pantry, meals, week, today, heading, openEditor, dismissEditor, setNotice }: PantryReviewOptions) {
  const reviewButton = useRef<HTMLButtonElement>(null);
  const amountsButton = useRef<HTMLButtonElement>(null);
  const returnToReview = useRef<ReviewMode | null>(null);
  const [pass, setPass] = useState<ReviewPass | null>(null);

  // Filters affect the visible rows only. Recompute reasons and eligibility from all live batches.
  const tasks = useMemo(() => pantryReviewTasks(pantry, meals, week, today), [pantry, meals, week, today]);
  const attentionIds = new Set<string>();
  const amountIds = new Set<string>();
  for (const task of tasks) {
    const optional = task.reasons.every(reason => reason.kind === "unknown");
    (optional ? amountIds : attentionIds).add(task.pantryId);
  }

  function startReview(mode: ReviewMode) {
    const ids = [...(mode === "attention" ? attentionIds : amountIds)];
    const stock = pantry.find(item => item.id === ids[0]);
    if (!stock) return;
    setNotice("");
    setPass({ mode, ids, index: 0 });
    openEditor(stock);
  }

  function closeEditor() {
    if (pass) returnToReview.current = pass.mode;
    setPass(null);
    dismissEditor();
  }

  function advanceReview() {
    if (!pass) return;
    // The order is pinned for this pass. Skip resolved tasks without adding new ones.
    const eligible = pass.mode === "attention" ? attentionIds : amountIds;
    const nextIndex = pass.ids.findIndex((id, index) => index > pass.index && eligible.has(id));
    const stock = pantry.find(item => item.id === pass.ids[nextIndex]);
    if (!stock) {
      setNotice(pass.mode === "amounts"
        ? `Amount pass finished. ${amountIds.size ? `${amountIds.size} ${amountIds.size === 1 ? "batch still has" : "batches still have"} an optional amount to add.` : "No optional amounts remain to add."}`
        : `Review pass finished. ${attentionIds.size ? `${attentionIds.size} ${attentionIds.size === 1 ? "batch still needs" : "batches still need"} review. Skipped or unresolved batches remain available for another pass.` : "No batches currently need past-date or selected-week unit review."}`);
      closeEditor();
      return;
    }
    setPass({ ...pass, index: nextIndex });
    openEditor(stock);
  }

  useEffect(() => {
    if (pass || !returnToReview.current) return;
    const trigger = returnToReview.current === "amounts" ? amountsButton.current : reviewButton.current;
    returnToReview.current = null;
    (trigger && !trigger.disabled ? trigger : heading.current)?.focus();
  }, [pass, heading]);

  const review = pass ? {
    position: pass.index + 1, total: pass.ids.length, last: pass.index === pass.ids.length - 1,
    reasons: tasks.find(task => task.pantryId === pass.ids[pass.index])?.reasons.map(reason => reason.message) ?? [],
    next: advanceReview,
  } : undefined;
  return { attentionIds, amountIds, reviewButton, amountsButton, startReview, review, closeEditor };
}
