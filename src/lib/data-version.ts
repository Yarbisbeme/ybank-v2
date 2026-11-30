/**
 * Cache keys and decision for the "data version" check (migration 20261130180000_my_data_version).
 * The browser caches accounts and movements; movements written by the server (bank email
 * ingestion) or from another device must still show up. The app polls my_data_version() and
 * refreshes only when it moved.
 */

export const dataVersionKeys = {
  version: ['sync', 'data-version'] as const,
  /** Queries a moved version makes stale (same keys the app's own saves invalidate). */
  accounts: ['accounts'] as const,
}

/**
 * True when the cached data must be refreshed. `previous` is undefined until a first value is
 * seen: the first value (restored from IndexedDB or the first fetch) only sets the baseline.
 * A null version means the user has no accounts yet.
 */
export function versionMoved(previous: string | null | undefined, next: string | null | undefined): boolean {
  return previous !== undefined && next !== undefined && previous !== next
}

/** How often the version is checked while the tab is visible (also on focus and on mount). */
export const DATA_VERSION_POLL_MS = 60_000
