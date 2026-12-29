"use client";

import { useCallback, useState } from "react";
import { DEFAULT_CHEF_PROMPT } from "./chef-request";
import { MAX_CHEF_REFINEMENT_LENGTH } from "./chef-schema";
import { queryRequestsRecipes } from "./recipe-query";
import type { Recipe } from "./recipe-types";
import type { useChefRequest } from "./use-chef-request";

type ComposerRequest = Pick<ReturnType<typeof useChefRequest>, "chefResult" | "askChef" | "cancelChef" | "clearChefResult">;

function isChefQuestion(text: string): boolean {
  return /\?|^(?:how|why|what|when|where|which|can|could|should|would|does|do|is|are|explain|describe|tell)\b/i.test(text);
}

export function useChefComposer(
  { chefResult, askChef, cancelChef, clearChefResult }: ComposerRequest,
  pinnedRecipe: Recipe | null,
) {
  const [query, setQuery] = useState("");
  const [discoveryQuery, setDiscoveryQuery] = useState("");
  const [chefRefinements, setChefRefinements] = useState<string[]>([]);
  const refining = Boolean(discoveryQuery && (chefResult || chefRefinements.length));

  function isRefinement(text: string) {
    return !pinnedRecipe && refining && !isChefQuestion(text) && !queryRequestsRecipes(text);
  }

  const composerError = isRefinement(query.trim()) && query.trim().length > MAX_CHEF_REFINEMENT_LENGTH
    ? `Keep dinner refinements to ${MAX_CHEF_REFINEMENT_LENGTH} characters. Shorten your draft and try again; your current choices are unchanged.` : "";

  const resetChefComposer = useCallback(() => {
    setQuery("");
    setDiscoveryQuery("");
    setChefRefinements([]);
  }, []);

  async function submitQuestion(prompt = query) {
    const text = prompt.trim() || (!pinnedRecipe && !chefResult && !chefRefinements.length ? discoveryQuery || DEFAULT_CHEF_PROMPT : "");
    if (!text) return;
    if (isRefinement(text)) {
      if (text.length > MAX_CHEF_REFINEMENT_LENGTH) return;
      if (chefRefinements.length >= 6 && !chefRefinements.includes(text)) return;
      const values = [...new Set([...chefRefinements, text])];
      setQuery("");
      setChefRefinements(values);
      clearChefResult();
      void askChef(discoveryQuery, { refinements: values });
    } else {
      setQuery("");
      if (!pinnedRecipe) setDiscoveryQuery(text);
      void askChef(text, { refinements: chefRefinements });
    }
  }

  function changeRefinements(values: string[]) {
    cancelChef();
    setChefRefinements(values);
    clearChefResult();
    if (discoveryQuery) void askChef(discoveryQuery, { refinements: values });
  }

  function retryQuestion(failedPrompt?: string) {
    void askChef(failedPrompt ?? chefResult?.requestQuery ?? query, { refinements: chefRefinements });
  }

  function cancelQuestion() {
    const lastPrompt = cancelChef();
    setQuery(lastPrompt);
  }

  return {
    query, setQuery, discoveryQuery, chefRefinements, refining, composerError,
    submitQuestion, changeRefinements, retryQuestion, cancelQuestion, resetChefComposer,
    clearRefinements: () => setChefRefinements([]),
  };
}
