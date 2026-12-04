import { describe, expect, it } from 'vitest'
import type { SpreadsheetColumnMap } from '@/features/statements/core/types'
import { loadSavedColumnMap, saveColumnMap, type StorageLike } from './column-map-storage'

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, val) => {
      map.set(key, val)
    },
  }
}

const sampleMap: SpreadsheetColumnMap = {
  headerRow: 0,
  dateColumn: 'Día',
  descriptionColumn: 'Concepto',
  amountColumn: 'Valor',
  debitColumn: null,
  creditColumn: null,
  referenceColumn: null,
  dateFormat: 'DD/MM/YYYY',
}

describe('column-map-storage', () => {
  it('saves and retrieves column maps by header signature', () => {
    const store = createMemoryStorage()
    saveColumnMap('dia|concepto|valor', sampleMap, store)
    expect(loadSavedColumnMap('dia|concepto|valor', store)).toEqual(sampleMap)
    expect(loadSavedColumnMap('other|sig', store)).toBeNull()
  })

  it('caps stored signatures at 30 entries', () => {
    const store = createMemoryStorage()
    for (let i = 0; i < 35; i++) {
      saveColumnMap(`sig-${i}`, sampleMap, store)
    }
    const raw = JSON.parse(store.getItem('ybank:statement-column-maps:v1')!)
    expect(Object.keys(raw)).toHaveLength(30)
  })
})
