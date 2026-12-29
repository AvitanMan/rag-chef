"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useAppSession } from "./app-session";
import { buildChefRequest, DEFAULT_CHEF_PROMPT, type ChefRequestContext, type ChefResponse, type ChefTurn } from "./chef-request";
import type { ChefDinnerContext } from "./chef-schema";
import { DEFAULT_COOKING_PROFILE, EMPTY_KITCHEN, type KitchenState } from "./kitchen-types";
import type { Recipe, RecipeMetadataMap } from "./recipe-types";
import type { useKitchen } from "./use-kitchen";

interface ChefRequestOptions extends ChefRequestContext {
  state: KitchenState;
  kitchenRef: RefObject<Pick<ReturnType<typeof useKitchen>, "state" | "saveState" | "getRevision" | "refreshSavedKitchen">>;
  onDiscussion: (recipe: Recipe, mealDate: string | null) => void;
  mergeChefMetadata: (updates: RecipeMetadataMap) => void;
}

type ChefError = { contextKey: string; message: string; prompt: string; localDiscovery: boolean };

function chefContextKey(
  { cookingProfile, pantry, meals, personalRecipeAmounts }: Pick<KitchenState, "cookingProfile" | "pantry" | "meals" | "personalRecipeAmounts">,
  settings: ChefRequestContext["settings"],
  today: string,
) {
  return JSON.stringify({
    profile: cookingProfile ?? DEFAULT_COOKING_PROFILE, pantry, meals,
    personalRecipeAmounts: personalRecipeAmounts ?? {}, settings, today,
  });
}

export function useChefRequest({ state, kitchenRef, onDiscussion, mergeChefMetadata, ...context }: ChefRequestOptions) {
  const { fetch: kitchenFetch } = useAppSession();
  const { settings, today, pinnedRecipe } = context;
  const { cookingProfile, pantry, meals, personalRecipeAmounts } = state;
  const contextKey = useMemo(
    () => chefContextKey({ cookingProfile, pantry, meals, personalRecipeAmounts }, settings, today),
    [cookingProfile, pantry, meals, personalRecipeAmounts, settings, today],
  );
  const [busyContext, setBusyContext] = useState<string | null>(null);
  const [storedError, setError] = useState<ChefError | null>(null);
  const [storedResult, setResult] = useState<(ChefResponse & { contextKey: string }) | null>(null);
  const [chefTurns, setTurns] = useState<ChefTurn[]>([]);
  const lastPrompt = useRef("");
  const activeRequest = useRef<AbortController | null>(null);
  const chefResult = storedResult?.contextKey === contextKey ? storedResult : null;

  const abortRequest = useCallback(() => {
    activeRequest.current?.abort();
    activeRequest.current = null;
  }, []);
  useEffect(() => abortRequest, [abortRequest, contextKey]);

  const cancelChef = useCallback(() => {
    abortRequest();
    setBusyContext(null);
    return lastPrompt.current;
  }, [abortRequest]);

  const resetChefConversation = useCallback(() => {
    setResult(null);
    setError(null);
    setTurns([]);
    lastPrompt.current = "";
  }, []);

  async function askChef(prompt: string, { override, refinements = [] }: { override?: ChefDinnerContext; refinements?: string[] } = {}) {
    abortRequest();
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    const query = prompt.trim() || DEFAULT_CHEF_PROMPT;
    const localDiscovery = !pinnedRecipe && !override;
    lastPrompt.current = query;
    setBusyContext(contextKey);
    setError(null);
    try {
      // A pending save can change the revision and saved meal while we wait.
      const deadline = Date.now() + 6000;
      while (["saving", "pending", "loading"].includes(kitchenRef.current.saveState) && Date.now() < deadline && !signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (signal.aborted) return;
      const kitchen = kitchenRef.current;
      if (kitchen.saveState !== "saved") throw new Error("Finish saving your kitchen before asking Chef. Resolve any save conflict, then retry.");
      const { body, continuingDiscussion, cookingScope } = await buildChefRequest({
        ...context, query, pantry, profile: cookingProfile ?? DEFAULT_COOKING_PROFILE,
        kitchenRevision: kitchen.getRevision(), meals: kitchen.state.meals,
        chefResult, chefTurns, refinements, override,
      });
      if (signal.aborted) return;
      const response = await kitchenFetch("/api/chef", {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify(body),
      });
      const data = await response.json() as ChefResponse & { error?: { code?: string; message?: string } };
      if (signal.aborted) return;
      if (response.status === 409 && data.error?.code === "kitchen_changed") {
        const current = await kitchenRef.current.refreshSavedKitchen(signal);
        if (signal.aborted) return;
        if (!current) throw new Error("Review the kitchen save status above, then retry Chef. Your draft is preserved.");
        setResult(null);
        setError({
          contextKey: chefContextKey(current.state ?? EMPTY_KITCHEN, settings, today),
          prompt: query, localDiscovery,
          message: "Your kitchen was refreshed from another tab. Retry Chef to use the latest saved amounts and cooking preferences.",
        });
        return;
      }
      if (!response.ok) throw new Error(data.error?.message || "Chef could not load the approved catalog. Please retry.");
      setResult({ ...data, contextKey, requestQuery: query });
      const resolved = data.resolvedContext;
      if (!pinnedRecipe && resolved?.recipeId) {
        const recipe = data.recipes.find(item => item.id === resolved.recipeId);
        if (recipe) onDiscussion(recipe, resolved.mealDate ?? null);
      }
      if (data.answerStatus !== "unverified") {
        const stepEvidenceId = body.context?.methodStep?.evidenceId ?? body.context?.stepEvidenceId;
        setTurns(turns => [...(continuingDiscussion ? turns : []), { query, answer: data.answer, cookingScope, stepEvidenceId }].slice(-3));
      }
      if (data.metadataByRecipeId) mergeChefMetadata(data.metadataByRecipeId);
    } catch (error) {
      if (signal.aborted) return;
      setResult(null);
      setError({ contextKey, prompt: query, localDiscovery, message: error instanceof Error ? error.message : "Chef could not load suggestions. Please retry." });
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setBusyContext(null);
      }
    }
  }

  return {
    askingChef: busyContext === contextKey, chefResult, chefTurns,
    chefError: storedError?.contextKey === contextKey ? storedError : null,
    // Local picks still need the failed search's exclusions after a stock change.
    localDiscoveryError: storedError?.localDiscovery ? storedError : null,
    askChef, cancelChef, resetChefConversation,
    clearChefResult: () => setResult(null),
    clearChefError: () => setError(null),
    clearChefDiscussion: () => { setTurns([]); setResult(null); },
  };
}
