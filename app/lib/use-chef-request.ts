"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useAppSession } from "./app-session";
import { buildChefRequest, buildCookingContext, DEFAULT_CHEF_PROMPT, type ChefRequestContext, type ChefResponse, type ChefTurn } from "./chef-request";
import { CHEF_STREAM_TYPE, readChefStream } from "./chef-reply";
import type { CookingSession } from "./cooking-session";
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
  const activeRequest = useRef<{ controller: AbortController; cooking: boolean } | null>(null);
  const session = context.cookingSession;
  // Changing steps can also race the initial recipe lookup. Timer ticks leave it alone.
  useEffect(() => () => {
    if (activeRequest.current?.cooking) activeRequest.current.controller.abort();
  }, [session?.id, session?.method, session?.step]);
  const chefResult = storedResult?.contextKey === contextKey ? storedResult : null;

  const abortRequest = useCallback(() => {
    activeRequest.current?.controller.abort();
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

  async function askChef(prompt: string, { cooking, refinements = [] }: { cooking?: CookingSession; refinements?: string[] } = {}) {
    abortRequest();
    const controller = new AbortController();
    activeRequest.current = { controller, cooking: Boolean(cooking) };
    const { signal } = controller;
    const query = prompt.trim() || DEFAULT_CHEF_PROMPT;
    const localDiscovery = !pinnedRecipe && !cooking;
    lastPrompt.current = query;
    setBusyContext(contextKey);
    setError(null);
    try {
      const override = cooking ? await buildCookingContext(cooking, query, today) : undefined;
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
        headers: { "content-type": "application/json", ...(cookingScope ? { accept: CHEF_STREAM_TYPE } : {}) },
        signal,
        body: JSON.stringify(body),
      });
      function publish(data: ChefResponse, checkingTip = false) {
        const result = { ...data, contextKey, requestQuery: query, checkingTip };
        setResult(result);
        const resolved = data.resolvedContext;
        if (!pinnedRecipe && resolved?.recipeId) {
          const recipe = data.recipes.find(item => item.id === resolved.recipeId);
          if (recipe) onDiscussion(recipe, resolved.mealDate ?? null);
        }
        if (data.answerStatus !== "unverified") {
          setTurns(turns => [...(continuingDiscussion ? turns : []), { query, answer: data.answer, cookingScope }].slice(-3));
        }
        if (data.metadataByRecipeId) mergeChefMetadata(data.metadataByRecipeId);
        return result;
      }
      if (cookingScope && response.ok && response.headers.get("content-type") === CHEF_STREAM_TYPE) {
        let first: ReturnType<typeof publish> | undefined;
        const tip = await readChefStream(response, signal, data => {
          first = publish(data, true);
          setBusyContext(null);
        });
        // A follow-up can replace this answer before the review finishes.
        setResult(current => current && current === first
          ? { ...current, checkingTip: false, ...(!signal.aborted ? tip : {}) } : current);
        return;
      }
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
      publish(data);
    } catch (error) {
      if (signal.aborted) return;
      setResult(null);
      setError({ contextKey, prompt: query, localDiscovery, message: error instanceof Error ? error.message : "Chef could not load suggestions. Please retry." });
    } finally {
      if (activeRequest.current?.controller === controller) {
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
