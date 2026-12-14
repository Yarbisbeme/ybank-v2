import { describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { ingestionKeys } from './ingestion-keys'
import { dropPendingReview } from './pending-queue'

// A dismissed email came back in the Buzón for a moment after the dismiss landed, because the
// cached queue still held it until the refetch arrived (QA, 2026-12-11).

describe('dropPendingReview', () => {
  it('removes only the resolved email from the cached queue', () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(ingestionKeys.pending, [{ id: 'a' }, { id: 'b' }, { id: 'c' }])

    dropPendingReview(queryClient, 'b')

    expect(queryClient.getQueryData(ingestionKeys.pending)).toEqual([{ id: 'a' }, { id: 'c' }])
  })

  it('nothing cached yet: leaves the queue empty instead of inventing one', () => {
    const queryClient = new QueryClient()

    dropPendingReview(queryClient, 'b')

    expect(queryClient.getQueryData(ingestionKeys.pending)).toBeUndefined()
  })
})
