"use client";

import { useCallback, useEffect, useState } from "react";
import { createCookingSession, type CookingSession } from "./cooking-session";
import type { PlannedMeal } from "./kitchen-types";
import { instructionSections } from "./recipe-presentation";
import type { Recipe } from "./recipe-types";
import { useCookingProgress } from "./use-cooking-progress";
import { useDinnerCompletion } from "./use-dinner-completion";

type CookingWorkspaceOptions = Parameters<typeof useDinnerCompletion>[0] & {
  drawerMeal?: PlannedMeal;
  closeDrawer: () => void;
  onCompleted: (meal: PlannedMeal) => void;
};

export function useCookingWorkspace({ drawerMeal, closeDrawer, onCompleted, ...options }: CookingWorkspaceOptions) {
  const completion = useDinnerCompletion(options);
  const { completedMeal, pendingSessionId, reset } = completion;
  const [cooking, setCooking] = useState(false);
  const [methodDinner, setMethodDinner] = useState<Pick<PlannedMeal, "id" | "date" | "status"> | null>(null);
  const [pendingCookingStart, setPendingCookingStart] = useState<CookingSession | null>(null);
  const cancelMethod = useCallback(() => setMethodDinner(null), []);
  const cancelStart = useCallback(() => setPendingCookingStart(null), []);
  const onSessionChanged = useCallback(() => {
    setCooking(false);
    reset();
  }, [reset]);
  const progress = useCookingProgress(onSessionChanged);
  const { cookingSession, persistCookingSession } = progress;

  useEffect(() => {
    if (!completedMeal) return;
    const timer = window.setTimeout(() => {
      // Plan can complete a dinner while another cooking session is paused.
      if (pendingSessionId && cookingSession?.id === pendingSessionId) {
        void persistCookingSession(null);
        setCooking(false);
      }
      reset();
      onCompleted(completedMeal);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [completedMeal, pendingSessionId, cookingSession, persistCookingSession, reset, onCompleted]);

  async function startCooking(recipe: Recipe, steps: string[], method: string, meal = drawerMeal) {
    if (!steps.length) return;
    const next = createCookingSession(recipe, steps, method, meal?.recipeId === recipe.id ? meal : undefined);
    if (progress.checkForExistingSession() || !await persistCookingSession(next)) {
      setPendingCookingStart(next);
      return;
    }
    closeDrawer();
    setCooking(true);
  }

  async function replaceSession() {
    if (!pendingCookingStart || !await persistCookingSession(pendingCookingStart)) return;
    cancelStart();
    closeDrawer();
    setCooking(true);
  }

  function cookMeal(date: string, showDinner: (date: string) => void) {
    const meal = options.meals[date];
    if (!meal?.recipe) return;
    const methods = instructionSections(meal.recipe);
    if (methods.length > 1) {
      showDinner(date);
      setMethodDinner({ date, id: meal.id, status: meal.status });
      return;
    }
    void startCooking(meal.recipe, methods[0]?.steps ?? meal.recipe.instructions, methods[0]?.title ?? "Source directions", meal);
  }

  function methodSelection(meal: PlannedMeal) {
    const methods = meal.recipe ? instructionSections(meal.recipe) : [];
    return {
      methods, cancelMethod,
      methodsOpen: methodDinner?.date === meal.date && methodDinner.id === meal.id && methodDinner.status === meal.status,
      selectMethod(index: number) {
        const method = methods[index];
        if (!method || !meal.recipe) return;
        cancelMethod();
        void startCooking(meal.recipe, method.steps, method.title, meal);
      },
    };
  }

  function beginCompletion(meal: PlannedMeal) {
    cancelMethod();
    completion.begin(meal);
  }

  function finish() {
    const meal = cookingSession?.plannedMeal;
    if (meal?.status === "planned") beginCompletion(meal);
    else completion.beginStandalone();
  }

  async function finishStandalone(onFinished: () => void) {
    if (!await persistCookingSession(null)) return;
    onFinished();
    reset();
    setCooking(false);
  }

  function close() {
    if (!completion.cancel()) return;
    setCooking(false);
    closeDrawer();
  }

  return {
    progress, cooking, resume: () => setCooking(true), close, startCooking, cookMeal, methodSelection, cancelMethod,
    pendingCookingStart, cancelStart, replaceSession, beginCompletion, finish, finishStandalone,
    completionKind: completion.kind, cancelCompletion: completion.cancel,
    plannedReview: completion.plannedReview(cooking, cookingSession),
  };
}
