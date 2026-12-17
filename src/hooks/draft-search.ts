/** How long the search waits after the last key before it filters (audit, «Pulido» 8). */
export const SEARCH_SETTLE_MS = 300;

/** What the filter store keeps for a typed query: blank means no search. */
export function searchFilterValue(draft: string): string | null {
  return draft.trim() ? draft : null;
}

/**
 * When to hand the typed query to the filter: null when the filter already has it, at once when the
 * box was emptied (the whole list comes back without a pause), otherwise once typing settles.
 */
export function searchCommitDelay(draft: string, committed: string | null): number | null {
  const next = searchFilterValue(draft);
  if (next === committed) return null;
  return next === null ? 0 : SEARCH_SETTLE_MS;
}
