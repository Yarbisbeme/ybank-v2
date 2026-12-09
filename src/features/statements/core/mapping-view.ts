import type { SpreadsheetColumnMap } from './types.ts'

export type MappingColumnField = 'date' | 'description' | 'amount'

export type MappingTrayMode = MappingColumnField | 'all' | null

export type RequestedMappingField = MappingColumnField | 'closed' | 'auto'

/** Returns whether amounts come in one signed column or split debit/credit columns. */
export function getAmountMode(columnMap: SpreadsheetColumnMap): 'single' | 'split' {
  return columnMap.debitColumn || columnMap.creditColumn ? 'split' : 'single'
}

/** Concise label for the active amount column(s) in the tactile rail. */
export function formatAmountColumnLabel(
  columnMap: SpreadsheetColumnMap,
  fallbackNone: string,
): string {
  if (getAmountMode(columnMap) === 'split') {
    if (columnMap.debitColumn && columnMap.creditColumn) {
      return `${columnMap.debitColumn} / ${columnMap.creditColumn}`
    }
    return columnMap.debitColumn || columnMap.creditColumn || fallbackNone
  }
  return columnMap.amountColumn || fallbackNone
}

/** Resolves whether and how the inline column-editor tray should render. */
export function resolveMappingTrayMode({
  requested,
  validCount,
  openedFromReview,
}: {
  requested: RequestedMappingField
  validCount: number
  openedFromReview: boolean
}): MappingTrayMode {
  if (validCount === 0) return 'all'
  if (requested === 'date' || requested === 'description' || requested === 'amount') {
    return requested
  }
  if (requested === 'closed') return null
  return openedFromReview ? 'amount' : null
}

/** Hover spotlight takes priority so the user sees any column live as they point at it. */
export function resolveSpotlightField({
  hoverField,
  trayMode,
}: {
  hoverField: MappingColumnField | null
  trayMode: MappingTrayMode
}): MappingColumnField | null {
  if (hoverField) return hoverField
  if (trayMode === 'date' || trayMode === 'description' || trayMode === 'amount') {
    return trayMode
  }
  return null
}

/** Toggles a rail column slot between open and closed. */
export function toggleMappingField(
  current: MappingTrayMode,
  field: MappingColumnField,
): RequestedMappingField {
  return current === field ? 'closed' : field
}
