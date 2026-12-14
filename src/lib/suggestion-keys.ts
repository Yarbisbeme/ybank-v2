/**
 * Query keys for "Ideas y mejoras" (migration 20261213100000_suggestions). Per user, so a shared
 * browser never shows one person's cards to another from the persisted cache.
 */
import type { IdeaSeat } from '@/features/suggestions/core/ideas';

export const suggestionKeys = {
  all: ['suggestions'] as const,
  admin: (userId: string | undefined) => ['suggestions', 'is-admin', userId] as const,
  mine: (userId: string | undefined) => ['suggestions', 'mine', userId] as const,
  workshop: (userId: string | undefined) => ['suggestions', 'workshop', userId] as const,
  /** The deck and the workshop read the same card from two seats, with different notes. */
  notes: (suggestionId: string, seat: IdeaSeat) => ['suggestions', 'notes', seat, suggestionId] as const,
}
