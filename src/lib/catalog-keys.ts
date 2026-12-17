/**
 * Query keys for the catalogs (banks, categories, tags), the profile, the card unlocks and the global search.
 * SSR hydration (DashboardProviders) and the hooks must build them here so they never drift.
 * QueryProvider skips persisting 'global-search' by its first segment.
 */
export const catalogKeys = {
  institutions: ['institutions'] as const,
  categories: ['categories'] as const,
  tags: ['tags'] as const,
  profile: ['user-profile'] as const,
  /** Card finishes earned with achievements (refresh_card_unlocks, plan step 8). */
  cardUnlocks: ['card-unlocks'] as const,
  globalSearch: (search: string) => ['global-search', search] as const,
}
