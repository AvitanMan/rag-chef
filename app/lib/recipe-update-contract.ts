import type { PlannedMeal } from "./kitchen-types";
import type { ShoppingDelta } from "./quantities";
import type { RecipeComparison } from "./recipe-comparison";

export interface RecipeUpdatePreviewRequest {
  date: string;
  expectedMealId: string;
  expectedRevision: number;
  timezone?: string;
}

export interface RecipeUpdateReview extends RecipeUpdatePreviewRequest {
  timezone: string;
  today: string;
  catalogRevision: number;
  digest: string;
}

export interface RecipeUpdateApplyRequest {
  commandId: string;
  review: RecipeUpdateReview;
}

export type RecipeUpdatePreviewResponse =
  | { status: "unavailable" }
  | { status: "unchanged" }
  | {
    status: "changed";
    comparison: RecipeComparison;
    replacement: PlannedMeal;
    shoppingDelta: ShoppingDelta[];
    review: RecipeUpdateReview | null;
    blocked?: string;
  };
