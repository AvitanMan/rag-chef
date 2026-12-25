"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppSession } from "./app-session";
import { COOKING_SESSION_KEY, parseCookingSession, writeCookingSession, type CookingSession } from "./cooking-session";

export function useCookingProgress(onSessionChanged: () => void) {
  const { local: privateStorage, storageKey } = useAppSession();
  const [cookingSession, setCookingSession] = useState<CookingSession | null>(null);
  // Reads compare against the latest storage value. Writes compare against the version the cook saw.
  const cookingSnapshot = useRef<string | null>(null);
  const cookingUnsaved = useRef(false);
  const cookingResolution = useRef(false);
  const [cookingResolving, setCookingResolving] = useState(false);
  const [cookingConflict, setCookingConflict] = useState<{ stored: string | null } | null>(null);
  const [renderedCookingSnapshot, setRenderedCookingSnapshot] = useState<string | null>(null);
  const [cookingStorageNotice, setCookingStorageNotice] = useState("");
  const [discardReview, setDiscardReview] = useState<{ session: CookingSession; snapshot: string | null } | null>(null);

  const recoverCookingSession = useCallback(() => {
    try {
      cookingSnapshot.current = privateStorage.getItem(COOKING_SESSION_KEY);
      setCookingSession(parseCookingSession(cookingSnapshot.current));
      setRenderedCookingSnapshot(cookingSnapshot.current);
    } catch { /* Cooking recovery never prevents the kitchen from opening. */ }
  }, [privateStorage]);

  const adoptCookingSnapshot = useCallback((text: string | null) => {
    setDiscardReview(null);
    if (cookingUnsaved.current) {
      setCookingConflict({ stored: text });
      setCookingStorageNotice("Another tab saved different cooking progress. Your unsaved progress is kept in this tab; choose which session to keep.");
      return;
    }
    const previous = parseCookingSession(cookingSnapshot.current);
    const next = parseCookingSession(text);
    cookingSnapshot.current = text;
    setRenderedCookingSnapshot(text);
    setCookingSession(next);
    if (previous?.id !== next?.id) onSessionChanged();
    setCookingStorageNotice("Cooking progress changed in another tab. The latest saved session is available here.");
  }, [onSessionChanged]);

  useEffect(() => {
    const sync = (event?: StorageEvent) => {
      if (event && event.key !== storageKey(COOKING_SESSION_KEY) && event.key !== null) return;
      try {
        const text = privateStorage.getItem(COOKING_SESSION_KEY);
        if (text !== cookingSnapshot.current) adoptCookingSnapshot(text);
      } catch { /* A failed read must not discard the session in this tab. */ }
    };
    window.addEventListener("storage", sync);
    const focus = () => sync();
    window.addEventListener("focus", focus);
    return () => { window.removeEventListener("storage", sync); window.removeEventListener("focus", focus); };
  }, [adoptCookingSnapshot, privateStorage, storageKey]);

  const saveCookingSnapshot = useCallback(async (next: CookingSession | null, expected: string | null): Promise<boolean> => {
    const save = () => {
      const result = writeCookingSession(privateStorage, expected, next);
      if (!result.saved) {
        adoptCookingSnapshot(result.stored);
        return false;
      }
      cookingUnsaved.current = false;
      setCookingConflict(null);
      cookingSnapshot.current = result.stored;
      // An elapsed timer can be saved here while its discard review is open.
      setDiscardReview(review => review && next?.id === review.session.id
        ? { session: next, snapshot: result.stored } : null);
      setRenderedCookingSnapshot(result.stored);
      setCookingSession(next);
      setCookingStorageNotice("");
      return true;
    };
    // Serialize writes from cooperating tabs, then check their exact snapshot.
    return navigator.locks ? navigator.locks.request(storageKey(COOKING_SESSION_KEY), save) : save();
  }, [adoptCookingSnapshot, privateStorage, storageKey]);

  const persistCookingSession = useCallback(async (next: CookingSession | null, expected = renderedCookingSnapshot): Promise<boolean> => {
    try {
      return await saveCookingSnapshot(next, expected);
    } catch {
      cookingUnsaved.current = true;
      setDiscardReview(null);
      setCookingSession(next);
      setCookingStorageNotice("Cooking progress could not be saved in this browser. Keep this tab open to retain it.");
      return true;
    }
  }, [renderedCookingSnapshot, saveCookingSnapshot]);

  // Another tab may have started cooking before its storage event reaches this tab.
  function checkForExistingSession() {
    try {
      const text = privateStorage.getItem(COOKING_SESSION_KEY);
      const current = parseCookingSession(text);
      if (current) {
        if (text !== cookingSnapshot.current) adoptCookingSnapshot(text);
        return true;
      }
    } catch { /* Retain the in-tab replacement prompt when storage is unavailable. */ }
    return Boolean(cookingSession);
  }

  function requestDiscard() {
    if (cookingSession) setDiscardReview({ session: cookingSession, snapshot: renderedCookingSnapshot });
  }

  async function confirmDiscard() {
    // A failed deletion must keep the reviewed session available for retry.
    if (!discardReview || !await saveCookingSnapshot(null, discardReview.snapshot)) return false;
    setDiscardReview(null);
    return true;
  }

  function acceptSavedSession() {
    if (cookingResolution.current || !cookingConflict) return;
    cookingUnsaved.current = false;
    setCookingConflict(null);
    adoptCookingSnapshot(cookingConflict.stored);
  }

  async function keepLocalProgress() {
    if (cookingResolution.current || !cookingConflict) return;
    cookingResolution.current = true;
    setCookingResolving(true);
    try {
      await persistCookingSession(cookingSession, cookingConflict.stored);
    } finally {
      cookingResolution.current = false;
      setCookingResolving(false);
    }
  }

  return {
    cookingSession, cookingStorageNotice, recoverCookingSession, persistCookingSession, checkForExistingSession,
    requestDiscard,
    discardReview: discardReview && discardReview.session === cookingSession ? {
      session: discardReview.session,
      close: () => setDiscardReview(null),
      confirm: confirmDiscard,
    } : null,
    cookingConflict: cookingConflict ? {
      resolving: cookingResolving,
      close: () => { if (!cookingResolution.current) setCookingConflict(null); },
      acceptSavedSession,
      keepLocalProgress,
    } : null,
  };
}
