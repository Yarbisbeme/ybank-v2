import { describe, expect, it } from 'vitest'
import { activeLens, lensFilters, monthRange } from './ledger-lens'

// Cuentas, component 2b ("libreta viva"): tapping a ledger row filters Movimientos to that kind of
// movement this month. The row is marked only while the list shows exactly what the row counts.

const today = new Date(2026, 11, 8) // 8 Dec 2026, local

describe('monthRange', () => {
  it('is the whole calendar month, as account_month_metrics counts it', () => {
    expect(monthRange(today)).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' })
    expect(monthRange(new Date(2026, 1, 3))).toEqual({ startDate: '2026-02-01', endDate: '2026-02-28' })
    expect(monthRange(new Date(2028, 1, 29))).toEqual({ startDate: '2028-02-01', endDate: '2028-02-29' })
  })
})

describe('lensFilters', () => {
  it('a lens sets the type and this month; the other filters are left alone', () => {
    expect(lensFilters('expense', today)).toEqual({ type: 'expense', startDate: '2026-12-01', endDate: '2026-12-31' })
  })

  it('no lens clears the type and the month it set', () => {
    expect(lensFilters(null, today)).toEqual({ type: null, startDate: null, endDate: null })
  })
})

describe('activeLens', () => {
  const month = { startDate: '2026-12-01', endDate: '2026-12-31' }
  const base = { type: null, categoryId: null, tagId: null, search: null, ...month }

  it('the list shows a kind for this month: that row is marked', () => {
    expect(activeLens({ ...base, type: 'income' }, today)).toBe('income')
    expect(activeLens({ ...base, type: 'transfer' }, today)).toBe('transfer')
  })

  it('a type for every month (the segmented control) does not mark the row: the sums would differ', () => {
    expect(activeLens({ ...base, type: 'expense', startDate: null, endDate: null }, today)).toBeNull()
  })

  it('another range, a category, a tag or a search: not what the row counts', () => {
    expect(activeLens({ ...base, type: 'expense', startDate: '2026-11-01', endDate: '2026-11-30' }, today)).toBeNull()
    expect(activeLens({ ...base, type: 'expense', categoryId: 'c1' }, today)).toBeNull()
    expect(activeLens({ ...base, type: 'expense', tagId: 't1' }, today)).toBeNull()
    expect(activeLens({ ...base, type: 'expense', search: 'uber' }, today)).toBeNull()
  })

  it('a blank search does not count as a search', () => {
    expect(activeLens({ ...base, type: 'expense', search: '  ' }, today)).toBe('expense')
  })

  it('no type: no lens', () => {
    expect(activeLens(base, today)).toBeNull()
  })
})
