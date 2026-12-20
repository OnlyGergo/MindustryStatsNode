import { useMemo, useState } from "react";

/** Series shown by default: the eight busiest. */
const DEFAULT_VISIBLE = 8;

/**
 * Legend selection derived from the current key list: the busiest few until the
 * user picks, and the user's pick only for the list it was made on, so new data
 * (a range change) falls back to the default without an extra render pass.
 */
export function useVisibleSet(sortedKeys: string[]) {
  const [pick, setPick] = useState<{ keys: string[]; set: Set<string> } | null>(null);
  const fallback = useMemo(() => new Set(sortedKeys.slice(0, DEFAULT_VISIBLE)), [sortedKeys]);
  const visible = pick?.keys === sortedKeys ? pick.set : fallback;
  const setVisible = (set: Set<string>) => setPick({ keys: sortedKeys, set });
  return [visible, setVisible] as const;
}

/** Keys of `values`-bearing series, busiest first. */
export function sortByValue(keys: string[], values: Record<string, number>): string[] {
  return [...keys].sort((a, b) => (values[b] || 0) - (values[a] || 0));
}
