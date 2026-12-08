// Cuentas, component 2b ("libreta viva"): a ledger row is a door to its movements. Tapping it
// filters Movimientos to that kind of movement this month (list_transactions counts kinds like
// the ledger does: backend PR #223). The row is marked only while the list shows exactly what the
// row counts, so the list always adds up to the figure that was tapped.

import { toIsoDate } from './spending'

export type LedgerLens = 'income' | 'expense' | 'transfer'

export interface LensFilterState {
  type: LedgerLens | null
  startDate: string | null
  endDate: string | null
  categoryId: string | null
  tagId: string | null
  search: string | null
}

/** The whole calendar month of `today`, as account_month_metrics counts it. */
export function monthRange(today: Date): { startDate: string; endDate: string } {
  const start = new Date(today.getFullYear(), today.getMonth(), 1)
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  return { startDate: toIsoDate(start), endDate: toIsoDate(end) }
}

/** The filters a lens sets (or clears, with null). Category, tag and search are left alone. */
export function lensFilters(
  lens: LedgerLens | null,
  today: Date,
): Pick<LensFilterState, 'type' | 'startDate' | 'endDate'> {
  if (!lens) return { type: null, startDate: null, endDate: null }
  return { type: lens, ...monthRange(today) }
}

/** The lens the list is showing, or null when the list is not exactly one ledger row. */
export function activeLens(filters: LensFilterState, today: Date): LedgerLens | null {
  if (!filters.type) return null
  const { startDate, endDate } = monthRange(today)
  if (filters.startDate !== startDate || filters.endDate !== endDate) return null
  if (filters.categoryId || filters.tagId || (filters.search ?? '').trim()) return null
  return filters.type
}
