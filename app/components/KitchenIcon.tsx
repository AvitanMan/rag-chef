import type { ReactNode } from "react";

const drawings = {
  plan: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18m-14 4h3m3 0h3" /></>,
  chef: <><path d="M5 11h14v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM2 12h3m14 0h3M4 8h16M9 7a3 3 0 0 1 6 0" /></>,
  recipes: <><path d="M12 6C8 4 6 4 2 5v14c4-1 6-1 10 1 4-2 6-2 10-1V5c-4-1-6-1-10 1Zm0 0v14" /></>,
  shopping: <><path d="M2 10h20l-3 10H5L2 10Zm4 0 4-6m8 6-4-6M9 13v4m6-4v4" /></>,
  pantry: <><rect x="6" y="3" width="12" height="4" rx="1" /><path d="M7 7v2l-2 3v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7l-2-3V7M5 13h14" /></>,
  settings: <><path d="M3 7h7m4 0h7M3 17h11m4 0h3" /><circle cx="12" cy="7" r="2" /><circle cx="16" cy="17" r="2" /></>,
  moon: <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>,
} satisfies Record<string, ReactNode>;

export type KitchenIconName = keyof typeof drawings;

export function KitchenIcon({ name }: { name: KitchenIconName }) {
  return <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{drawings[name]}</svg>;
}
