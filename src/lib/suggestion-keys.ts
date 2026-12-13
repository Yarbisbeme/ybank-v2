/**
 * Query keys for "Ideas y mejoras" (migration 20261213100000_suggestions). Per user, so a shared
 * browser never shows one person's cards to another from the persisted cache.
 */
export const suggestionKeys = {
  all: ['suggestions'] as const,
  admin: (userId: string | undefined) => ['suggestions', 'is-admin', userId] as const,
  mine: (userId: string | undefined) => ['suggestions', 'mine', userId] as const,
  workshop: (userId: string | undefined) => ['suggestions', 'workshop', userId] as const,
  notes: (suggestionId: string) => ['suggestions', 'notes', suggestionId] as const,
}
