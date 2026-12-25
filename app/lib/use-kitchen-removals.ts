"use client";

import { useState } from "react";
import type { KitchenCommandInput, KitchenCommandSender } from "./kitchen-commands";
import type { KitchenState, PantryStock, PlannedMeal } from "./kitchen-types";

interface Removal {
  id: string;
  label: string;
  pantry: PantryStock[];
  meals: PlannedMeal[];
}

interface KitchenRemovalsOptions {
  pantry: PantryStock[];
  meals: KitchenState["meals"];
  command: KitchenCommandSender;
  onNotice: (message: string) => void;
}

export function useKitchenRemovals({ pantry, meals, command, onNotice }: KitchenRemovalsOptions) {
  const [removals, setRemovals] = useState<Removal[]>([]);

  function remove(input: KitchenCommandInput, snapshot: Omit<Removal, "id">) {
    if (!command(input)) {
      onNotice("This removal was not applied. Resolve pending kitchen changes and try again.");
      return;
    }
    const entry = { id: crypto.randomUUID(), ...snapshot };
    onNotice("");
    setRemovals(items => [...items, entry]);
  }

  function removePantryItem(id: string) {
    const item = pantry.find(stock => stock.id === id);
    if (!item) return;
    remove(
      { type: "RemovePantryBatch", snapshot: item },
      { label: `Removed ${item.name}.`, pantry: [item], meals: [] },
    );
  }

  function removeMeals(dates: string[]) {
    const removed = dates.map(date => meals[date]).filter(meal => meal && !meal.locked && meal.status !== "cooked");
    if (!removed.length) return;
    const dinners = removed.map(meal => ({ date: meal.date, expectedMealId: meal.id }));
    const label = removed.length === 1 ? `Removed ${removed[0].title}.` : `Removed ${removed.length} dinners.`;
    remove({ type: "RemoveDinners", dinners }, { label, pantry: [], meals: removed });
  }

  function dismissRemoval(id: string) {
    setRemovals(items => items.filter(item => item.id !== id));
  }

  function undoRemoval(removal: Removal) {
    const blocked = removal.meals.filter(meal => meals[meal.date]);
    const restoring = removal.meals.filter(meal => !meals[meal.date]);
    const pantryRows = removal.pantry.filter(item => !pantry.some(stock => stock.id === item.id));
    if (pantry.length + pantryRows.length > 500) {
      onNotice("Make room in your pantry before restoring these ingredients.");
      return;
    }
    if ((pantryRows.length || restoring.length) && !command({ type: "RestoreRemoved", pantry: pantryRows, meals: restoring })) {
      onNotice("Undo was not applied. Resolve pending kitchen changes and try again.");
      return;
    }
    if (blocked.length) {
      // Retry only the occupied dates, even if a restored dinner is later removed again.
      setRemovals(items => items.map(item => item.id === removal.id ? { ...item, pantry: [], meals: blocked } : item));
      onNotice("A dinner now occupies a removed dinner’s date. It was kept; free that date to undo the remaining removal.");
    } else {
      dismissRemoval(removal.id);
      onNotice("Removal undone.");
    }
  }

  return {
    latestRemoval: removals.at(-1),
    earlierRemovals: removals.slice(0, -1),
    removePantryItem, removeMeals, undoRemoval, dismissRemoval,
  };
}
