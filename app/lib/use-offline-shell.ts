"use client";

import { useEffect } from "react";

export function useOfflineShell(hosted: boolean) {
  useEffect(() => {
    if (hosted || process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    void navigator.serviceWorker.register("/kitchen-sw.js").then(async registered => {
      if (cancelled) { await registered.unregister(); return; }
      const registration = await navigator.serviceWorker.ready;
      if (cancelled) { await registration.unregister(); return; }
      const urls = ["/", ...performance.getEntriesByType("resource").map((entry) => entry.name)];
      registration.active?.postMessage({ type: "CACHE_SHELL", urls });
    }).catch(() => { /* D1 and browser drafts still work without an offline shell. */ });
    return () => { cancelled = true; };
  }, [hosted]);
}
