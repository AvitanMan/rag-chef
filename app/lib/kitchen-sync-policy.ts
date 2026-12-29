import { combineKitchenEdits } from "./kitchen-merge";
import type { KitchenMergeBase } from "./kitchen-recovery";
import { EMPTY_KITCHEN, type KitchenDocument, type KitchenState } from "./kitchen-types";
import { validateKitchenWrite } from "./kitchen-validation";

export function checkedDocument(document: KitchenDocument): KitchenDocument {
  if (!document || document.state === null && document.revision !== 0) throw new Error("The saved kitchen is invalid.");
  validateKitchenWrite({ revision: document.revision, state: document.state === null ? EMPTY_KITCHEN : document.state });
  return document;
}

export function confirmedBase(document: KitchenDocument): KitchenMergeBase {
  return { revision: document.revision, state: structuredClone(document.state ?? EMPTY_KITCHEN) };
}

export type ConflictReview = { document: KitchenDocument; base: KitchenMergeBase | null; revisionConflict: boolean };

export function evaluateCombination(review: ConflictReview | null, draft: KitchenState, canEditProfile: boolean): ReturnType<typeof combineKitchenEdits> {
  if (!review) return { reason: "" };
  if (!review.revisionConflict) return { reason: "The server rejected this change. Choose a version to keep." };
  if (!review.base || review.document.revision <= review.base.revision) return { reason: "The original saved version for this draft is unavailable." };
  return combineKitchenEdits(review.base.state, draft, review.document.state ?? EMPTY_KITCHEN, canEditProfile, review.document.revision);
}
