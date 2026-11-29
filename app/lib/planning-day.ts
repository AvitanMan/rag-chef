import type { HouseholdContext } from "./household";
import { householdDate } from "./private-storage";

export function planningTimezone(input: { timezone?: string }, context: HouseholdContext): string {
  return context.mode === "hosted" ? context.timezone : input.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Find the actual change of civil day, including short or long days at a DST transition. */
export function dayExpiresAt(today: string, timezone: string): number {
  let lower = Math.floor(Date.now() / 1_000);
  let upper = lower + 48 * 3600;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (householdDate(timezone, new Date(middle * 1_000)) === today) lower = middle + 1;
    else upper = middle;
  }
  return upper;
}
