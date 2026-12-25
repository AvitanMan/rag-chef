"use client";

import { useCallback, useMemo, useState } from "react";
import type { KitchenCommandSender } from "./kitchen-commands";
import type { PantryLocation, PantryStock } from "./kitchen-types";
import {
  locatedPantryDraft, pantryInputProblem, pantryInputStock, quickPantryAdditions, reconcilePantryDraftLocations,
  type PantryDraftLocations, type PantryInputRow,
} from "./pantry-input";

type PantryAddition = { ids: string[]; reviewed: boolean };
type PantryPreview = { rows: PantryInputRow[]; preserveDraft: boolean };

interface PantryAddOptions {
  pantry: PantryStock[];
  today: string;
  disabled: boolean;
  command: KitchenCommandSender;
  onAdded: (addition: PantryAddition) => void;
}

export function usePantryAdd({ pantry, today, disabled, command, onAdded }: PantryAddOptions) {
  const [draft, setDraftState] = useState<{ text: string; locations: PantryDraftLocations }>({ text: "", locations: {} });
  const [preview, setPreview] = useState<PantryPreview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [added, setAdded] = useState<PantryAddition>({ ids: [], reviewed: false });
  const visibleAddedIds = useMemo(() => {
    if (!added.ids.length) return [];
    const currentIds = new Set(pantry.map(stock => stock.id));
    return added.ids.filter(id => currentIds.has(id));
  }, [added.ids, pantry]);

  const setDraft = useCallback((text: string) => {
    setDraftState(current => ({ text, locations: reconcilePantryDraftLocations(current.text, text, current.locations) }));
  }, []);
  const setDraftLocation = useCallback((key: string, location: PantryLocation | undefined) => {
    setDraftState(current => ({ ...current, locations: { ...current.locations, [key]: location ?? "" } }));
  }, []);
  const closePreview = useCallback(() => setPreview(null), []);

  function changePreview(rows: PantryInputRow[]) {
    setPreview(current => current && { ...current, rows });
    setError("");
  }

  function reject(message: string): false {
    setError(message);
    return false;
  }

  function save(rows: PantryInputRow[], options: { reviewed: boolean; preserveDraft: boolean }) {
    const problem = pantryInputProblem(rows, pantry);
    if (problem) return reject(problem);
    const batches = rows.map(row => pantryInputStock(row, crypto.randomUUID()));
    if (!command({ type: "AddPantryBatches", batches })) {
      return reject("Ingredients were not added. Your draft is kept. Resolve pending kitchen changes and try again.");
    }
    const addition = { ids: batches.map(batch => batch.id), reviewed: options.reviewed };
    setAdded(addition);
    if (!options.preserveDraft) setDraft("");
    onAdded(addition);
    return batches;
  }

  function confirmPreview() {
    if (!preview || disabled) return;
    if (save(preview.rows, { reviewed: true, preserveDraft: preview.preserveDraft })) {
      closePreview();
      setError("");
    }
  }

  function submit(rows: PantryInputRow[], { preserveDraft = false, reviewLocations = false } = {}) {
    setError("");
    setNotice("");
    if (disabled) return reject("Wait for the kitchen to load or resolve its saved changes before adding stock.");
    if (!rows.length) return reject("Enter at least one ingredient.");

    const quick = reviewLocations && rows.some(row => row.location) ? null : quickPantryAdditions(rows, pantry, today);
    if (quick === null) {
      setPreview({ rows, preserveDraft });
      return true;
    }
    // Validate the original input before skipping ingredients already in stock.
    const problem = pantryInputProblem(rows, []);
    if (problem) return reject(problem);
    if (!quick.length) {
      setNotice("Already in your pantry in this location. Open ingredient details to change an amount or add more.");
      if (!preserveDraft) setDraft("");
      return true;
    }
    const batches = save(quick, { reviewed: false, preserveDraft });
    if (!batches) return false;
    const label = batches.length === 1 ? batches[0].name : `${batches.length} ingredients`;
    setNotice(`Added ${label}.${quick.length < rows.length ? " Ingredients already on your list were kept as they are." : ""}`);
    return true;
  }

  // Pantry shows placements before submission. Chef needs a review for located rows.
  function addFromChef(text = draft.text) {
    const rows = locatedPantryDraft(text, draft.locations).map(entry => entry.row);
    return submit(rows, { reviewLocations: true });
  }

  return {
    draft: draft.text, draftLocations: draft.locations, setDraft, setDraftLocation,
    addFromChef, addRows: (rows: PantryInputRow[], preserveDraft = false) => submit(rows, { preserveDraft }),
    previewRows: preview?.rows, changePreview, closePreview, confirmPreview, disabled,
    error, notice, added, visibleAddedIds, dismiss: () => setAdded({ ids: [], reviewed: false }),
  };
}
