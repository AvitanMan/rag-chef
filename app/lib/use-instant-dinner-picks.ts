"use client";

import { useEffect, useMemo, useState } from "react";
import { rankInstantDinnerCandidates, type DinnerCandidate, type DinnerCandidateOptions } from "./dinner-candidates";

type InstantDinnerOptions = Omit<DinnerCandidateOptions, "plannedMeal" | "selectedKeys"> & {
  active: boolean;
  ready: boolean;
};

type Ranking = {
  options: DinnerCandidateOptions;
  picks: DinnerCandidate[] | null;
};

export function useInstantDinnerPicks({
  active, ready, recipes, kitchen, today, date, portions, metadata, constraints, contentHashesByRecipeId,
}: InstantDinnerOptions) {
  const options = useMemo(() => active && ready && recipes.length
    ? { recipes, kitchen, today, date, portions, metadata, constraints, contentHashesByRecipeId }
    : null, [active, ready, recipes, kitchen, today, date, portions, metadata, constraints, contentHashesByRecipeId]);
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!options) return;
    const controller = new AbortController();
    void rankInstantDinnerCandidates(options, controller.signal).then(picks => {
      if (!controller.signal.aborted) setRanking({ options, picks });
    }).catch(() => {
      if (!controller.signal.aborted) setRanking({ options, picks: null });
    });
    return () => controller.abort();
  }, [options, attempt]);

  function retryRanking() {
    setRanking(null);
    setAttempt(previous => previous + 1);
  }

  // Hide previous choices immediately, even before the effect cancels their scan.
  const current = ranking?.options === options ? ranking : null;
  return {
    // Chef uses null outside local discovery and an empty list while waiting for picks.
    instantCandidates: active ? current?.picks ?? [] : null,
    rankingPending: Boolean(options && !current),
    rankingError: current?.picks === null,
    retryRanking,
  };
}
