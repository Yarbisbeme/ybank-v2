import type { SpreadsheetColumnMap } from '@/features/statements/core/types'

export const COLUMN_MAPS_STORAGE_KEY = 'ybank:statement-column-maps:v1'
const MAX_SAVED_SIGNATURES = 30

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

interface StoredColumnMapEntry {
  map: SpreadsheetColumnMap
  savedAt: string
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function readAllMaps(storage: StorageLike | null): Record<string, StoredColumnMapEntry> {
  if (!storage) return {}
  try {
    const raw = storage.getItem(COLUMN_MAPS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, StoredColumnMapEntry>
  } catch {
    return {}
  }
}

export function loadSavedColumnMap(
  signature: string,
  storage?: StorageLike | null,
): SpreadsheetColumnMap | null {
  if (!signature) return null
  const store = resolveStorage(storage)
  const all = readAllMaps(store)
  return all[signature]?.map ?? null
}

export function saveColumnMap(
  signature: string,
  map: SpreadsheetColumnMap,
  storage?: StorageLike | null,
): void {
  if (!signature) return
  const store = resolveStorage(storage)
  if (!store) return

  const all = readAllMaps(store)
  all[signature] = { map, savedAt: new Date().toISOString() }

  // Keep only the most recent signatures so localStorage stays bounded.
  const entries = Object.entries(all).sort((a, b) =>
    (b[1]?.savedAt ?? '').localeCompare(a[1]?.savedAt ?? ''),
  )
  const trimmed = Object.fromEntries(entries.slice(0, MAX_SAVED_SIGNATURES))

  try {
    store.setItem(COLUMN_MAPS_STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    // Ignore storage quota / privacy mode errors gracefully.
  }
}
