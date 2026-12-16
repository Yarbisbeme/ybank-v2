import type { QueryClient } from '@tanstack/react-query'
import { ingestionKeys } from './ingestion-keys'

/**
 * Takes a resolved email out of the cached review queue right away. The Buzón hides a dismissed
 * row only until the dismiss lands; if the cached queue still held it, the row came back for a
 * moment until the refetch arrived (QA, 2026-12-11). The refetch that follows confirms it.
 */
export function dropPendingReview(queryClient: QueryClient, emailId: string): void {
  queryClient.setQueryData<Array<{ id: string }>>(ingestionKeys.pending, (rows) =>
    rows?.filter((row) => row.id !== emailId),
  )
}

/** An undone answer puts its emails back in the cached queue right away, newest first as the server gives them. */
export function restorePendingReviews(
  queryClient: QueryClient,
  restored: Array<{ id: string; received_at: string }>,
): void {
  queryClient.setQueryData<Array<{ id: string; received_at: string }>>(ingestionKeys.pending, (rows = []) =>
    [...rows.filter((row) => !restored.some((r) => r.id === row.id)), ...restored].sort((a, b) =>
      b.received_at.localeCompare(a.received_at),
    ),
  )
}
