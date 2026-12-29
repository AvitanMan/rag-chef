"use client";

import type { View } from "../lib/kitchen-navigation";
import { KitchenIcon, type KitchenIconName } from "./KitchenIcon";

type NavigationCount = { value: number; text: string };

interface KitchenNavigationProps {
  view: View;
  disabled: boolean;
  navigate: (next: View) => void;
  openShopping: () => void;
  shoppingBadge: NavigationCount;
  pantryBadge: NavigationCount;
}

export function KitchenNavigation({ view, disabled, navigate, openShopping, shoppingBadge, pantryBadge }: KitchenNavigationProps) {
  return (
    <>
      <NavButton disabled={disabled} active={view === "plan"} icon="plan" label="Plan" onClick={() => navigate("plan")} />
      <NavButton disabled={disabled} active={view === "chef"} icon="chef" label="Chef" onClick={() => navigate("chef")} />
      <NavButton disabled={disabled} active={view === "recipes"} icon="recipes" label="Recipes" onClick={() => navigate("recipes")} />
      <NavButton disabled={disabled} active={view === "shop"} icon="shopping" label="Shopping" onClick={() => openShopping()} count={shoppingBadge} />
      <NavButton disabled={disabled} active={view === "pantry"} icon="pantry" label="Pantry" onClick={() => navigate("pantry")} count={pantryBadge} />
    </>
  );
}

function NavButton({
  active,
  disabled,
  icon,
  label,
  onClick,
  count,
}: {
  active: boolean;
  disabled: boolean;
  icon: KitchenIconName;
  label: string;
  onClick: () => void;
  count?: NavigationCount;
}) {
  return (
    <button disabled={disabled} className={`nav-button ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}
      aria-label={count?.value ? `${label}, ${count.text}` : label} onClick={onClick}>
      <span className="nav-icon" aria-hidden="true"><KitchenIcon name={icon} /></span>
      <span>{label}</span>
      {count?.value ? <span className="nav-count" aria-hidden="true">{count.value}</span> : null}
    </button>
  );
}
