import type { FillEmptyDaysApplyRequest, FillEmptyDaysPreviewResponse } from "./fill-empty-days-contract";
import { parseFillEmptyDaysApply } from "./kitchen-command-validation";

export const PENDING_DINNER_SAVE_KEY = "pending-reviewed-dinners";

export interface PendingDinnerSave {
  request: FillEmptyDaysApplyRequest;
  dinners: { date: string; id: string; reason: string }[];
}

export function readPendingDinnerSave(storage: Storage): PendingDinnerSave | null {
  try {
    const value = JSON.parse(storage.getItem(PENDING_DINNER_SAVE_KEY) ?? "null");
    if (!value || !Array.isArray(value.dinners) || !value.dinners.length || value.dinners.length > 7) return null;
    const request = parseFillEmptyDaysApply(value.request);
    if (!value.dinners.every((meal: PendingDinnerSave["dinners"][number]) => meal && typeof meal.id === "string"
      && /^\d{4}-\d{2}-\d{2}$/.test(meal.date) && typeof meal.reason === "string")) return null;
    return { request, dinners: value.dinners };
  } catch { return null; }
}

export interface DinnerReviewRequest {
  week: string;
  preview: (signal: AbortSignal) => Promise<FillEmptyDaysPreviewResponse>;
}
