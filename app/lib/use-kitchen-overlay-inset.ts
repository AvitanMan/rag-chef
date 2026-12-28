"use client";

import { useEffect, useRef } from "react";

export function useKitchenOverlayInset(hasRemovals: boolean) {
  const recoveryRef = useRef<HTMLElement>(null);
  const mobileNavRef = useRef<HTMLElement>(null);

  // Fixed controls reserve scroll space; only obscured focus should move the page.
  useEffect(() => {
    let frame = 0;
    const overlayInset = () => {
      const tops = [recoveryRef.current, mobileNavRef.current]
        .filter((element): element is HTMLElement => Boolean(element?.getClientRects().length))
        .map(element => element.getBoundingClientRect().top);
      const inset = tops.length ? Math.max(12, window.innerHeight - Math.min(...tops) + 12) : 12;
      document.documentElement.style.setProperty("--kitchen-overlay-inset", `${inset}px`);
      return inset;
    };
    const revealFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.closest(".main-content") || target.closest("dialog, .removal-recovery")) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (target !== document.activeElement) return;
        const bottom = window.innerHeight - overlayInset();
        const box = target.getBoundingClientRect();
        if (box.height > bottom - 12) return;
        if (box.bottom > bottom) window.scrollBy({ top: box.bottom - bottom, behavior: "instant" });
        else if (box.top < 12) window.scrollBy({ top: box.top - 12, behavior: "instant" });
      });
    };
    const observer = new ResizeObserver(overlayInset);
    for (const element of [recoveryRef.current, mobileNavRef.current]) if (element) observer.observe(element);
    overlayInset();
    window.addEventListener("resize", overlayInset);
    document.addEventListener("focusin", revealFocus);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect();
      window.removeEventListener("resize", overlayInset);
      document.removeEventListener("focusin", revealFocus);
      document.documentElement.style.removeProperty("--kitchen-overlay-inset");
    };
  }, [hasRemovals]);

  return { recoveryRef, mobileNavRef };
}
