'use client'

import { QueryClient, useIsRestoring, type Query } from '@tanstack/react-query'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { del, get, set } from 'idb-keyval'
import { useState } from 'react'
import { publicEnv } from '@/shared/config/env'
import { cacheBuster, currentCacheOwner } from '@/lib/cache-owner'

const STORAGE_PREFIX = 'ybank-offline-'
const MAX_AGE = 1000 * 60 * 60 * 24 * 7

// Only data the app needs offline is written to IndexedDB. Search previews are
// throwaway; failed or pending queries carry nothing worth restoring.
// A bank email's text is read on demand and never kept on the device.
// Idea cards are a conversation with the workshop: a restored copy would show an old stage or an
// old note until it went stale, so they are always read fresh.
const NOT_PERSISTED = new Set(['global-search', 'inbound-email-body', 'suggestions'])
// An account's card digits (its debit card) are small and must be what the DB has: a restored copy
// brought back the old card after saving and reloading, until it went stale an hour later.
// Whether a notice is already recorded is asked each time: an old answer would offer to join a
// movement that changed.
const NOT_PERSISTED_KEYS = new Set(['ingestion/digit-aliases', 'ingestion/matches'])
function shouldPersist(query: Query): boolean {
  return (
    query.state.status === 'success' &&
    !NOT_PERSISTED.has(String(query.queryKey[0])) &&
    !NOT_PERSISTED_KEYS.has(query.queryKey.slice(0, 2).join('/'))
  )
}

function RestoreGatekeeper({ children }: { children: React.ReactNode }) {
  // Restoring from IndexedDB takes milliseconds; rendering before it finishes
  // would flash empty states. Full SSR of the dashboard comes with
  // HydrationBoundary in Phase 3.
  return useIsRestoring() ? null : <>{children}</>
}

export default function QueryProvider({
  children,
  userId = null,
}: {
  children: React.ReactNode
  /** The signed-in user (null offline): the cache restores only for its owner. */
  userId?: string | null
}) {
  const [owner] = useState(() => currentCacheOwner(userId))
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 60,
        gcTime: MAX_AGE,
        networkMode: 'offlineFirst',
      },
    },
  }))

  // idb-keyval only touches IndexedDB when called, so creating the persister is
  // safe during SSR; the provider restores on the client.
  const [persister] = useState(() => createAsyncStoragePersister({
    storage: {
      getItem: (key) => get(`${STORAGE_PREFIX}${key}`),
      setItem: (key, value) => set(`${STORAGE_PREFIX}${key}`, value),
      removeItem: (key) => del(`${STORAGE_PREFIX}${key}`),
    },
  }))

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister,
        // A cache written by another release is thrown away instead of restored: its queries may
        // have another shape (archived accounts without `account` broke Cuentas, 2026-12-02).
        // The owner too: another user's cache is never restored (a new user got the previous
        // user's profile and never saw the tour, QA 2026-12-08).
        buster: cacheBuster(publicEnv.NEXT_PUBLIC_BUILD_ID, owner),
        maxAge: MAX_AGE,
        dehydrateOptions: { shouldDehydrateQuery: shouldPersist },
      }}
    >
      <RestoreGatekeeper>{children}</RestoreGatekeeper>
    </PersistQueryClientProvider>
  )
}
