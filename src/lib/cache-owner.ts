// The offline cache (IndexedDB) belongs to one user. Its buster carries the owner's id, so a cache
// written for another user is thrown away instead of restored: a new user on a browser someone
// else used got that person's profile ("tour already seen") and never saw the tour (QA, 2026-12-08).

export const CACHE_OWNER_KEY = 'ybank:cache-owner'

/** The signed-in user; offline (no user from the server) the last owner, so the cache still restores. */
export function resolveCacheOwner(userId: string | null, storedOwner: string | null): string {
  return userId ?? storedOwner ?? 'anonymous'
}

export function cacheBuster(buildId: string | undefined, owner: string): string {
  return `${buildId ?? 'dev'}:${owner}`
}

/** Reads and records the owner in the browser (localStorage); safe during SSR. */
export function currentCacheOwner(userId: string | null): string {
  if (typeof window === 'undefined') return resolveCacheOwner(userId, null)
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(CACHE_OWNER_KEY)
  } catch {
    // storage blocked: the signed-in user still decides
  }
  const owner = resolveCacheOwner(userId, stored)
  if (userId && userId !== stored) {
    try {
      window.localStorage.setItem(CACHE_OWNER_KEY, userId)
    } catch {
      // ignore
    }
  }
  return owner
}
