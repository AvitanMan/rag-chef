"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

let scrollLocks = 0;
let previousOverflow = { root: "", body: "" };
function lockPageScroll() {
  if (scrollLocks++ === 0) {
    previousOverflow = { root: document.documentElement.style.overflow, body: document.body.style.overflow };
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
  }
  return () => {
    if (--scrollLocks === 0) {
      document.documentElement.style.overflow = previousOverflow.root;
      document.body.style.overflow = previousOverflow.body;
    }
  };
}

function restoreModalFocus(dialog: HTMLDialogElement, trigger: HTMLElement | null, requested?: RefObject<HTMLElement | null>) {
  if (document.querySelector("dialog:modal")) return;
  const active = document.activeElement;
  // A new screen may have already focused its heading or form.
  if (active instanceof HTMLElement && active !== document.body && active !== trigger && active.isConnected && !dialog.contains(active)) return;
  const target = requested?.current;
  if (target?.isConnected) target.focus();
  else if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus();
  else [...document.querySelectorAll<HTMLElement>(".nav-button.active")].find(element => element.getClientRects().length)?.focus();
}

/** Native modality keeps the rest of the page inert, including for screen readers. */
export function Modal({ children, close, className, label, labelledBy, initialFocus, returnFocus }: {
  children: ReactNode;
  close: () => void;
  className: string;
  label?: string;
  labelledBy?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockPageScroll();
    dialog.showModal();
    initialFocus?.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      unlock();
      queueMicrotask(() => restoreModalFocus(dialog, trigger, returnFocus));
    };
  }, [initialFocus, returnFocus]);
  return <dialog ref={ref} className={`accessible-modal ${className}`} aria-modal="true" aria-label={label} aria-labelledby={labelledBy}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
    onKeyDown={(event) => {
      if (event.key !== "Tab") return;
      const elements = [...event.currentTarget.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]')]
        .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
      const first = elements[0], last = elements.at(-1);
      if (!first) { event.preventDefault(); return; }
      const active = document.activeElement;
      // Details dialogs focus their heading first; it precedes the tab sequence without being in it.
      const beforeFirst = active instanceof Node && Boolean(first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING);
      if (event.shiftKey && (active === first || active === ref.current || beforeFirst)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>{children}</dialog>;
}
