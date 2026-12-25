"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import type { View } from "./kitchen-navigation";

type EntryFocus = "chef" | "shop" | null;

export function useViewScrollAndFocus(view: View) {
  const scrollPositions = useRef<Partial<Record<View, number>>>({});
  const focusHeadingOnEntry = useRef<EntryFocus>(null);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const shoppingDinnerHeading = useRef<HTMLHeadingElement>(null);

  const requestEntryFocus = useCallback((target: EntryFocus) => {
    focusHeadingOnEntry.current = target;
  }, []);

  useLayoutEffect(() => {
    const remember = () => { scrollPositions.current[view] = window.scrollY; };
    const restoreScroll = (top: number) => {
      window.scrollTo({ top, left: 0, behavior: "instant" });
      remember();
      window.addEventListener("scroll", remember, { passive: true });
    };
    const freshEntry = focusHeadingOnEntry.current === view;
    focusHeadingOnEntry.current = null;
    if (freshEntry) {
      // Set arrival focus before the user can tab to or activate a result.
      restoreScroll(0);
      const heading = view === "shop" ? shoppingDinnerHeading : viewHeading;
      heading.current?.focus({ preventScroll: true });
      return () => window.removeEventListener("scroll", remember);
    }
    const previousTop = scrollPositions.current[view] ?? 0;
    const frame = requestAnimationFrame(() => restoreScroll(previousTop));
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", remember); };
  }, [view]);

  return { viewHeading, shoppingDinnerHeading, requestEntryFocus };
}
