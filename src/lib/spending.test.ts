import { describe, expect, it } from 'vitest'
import { categoryBreakdown, categoryDistribution, dashboardWindow, monthSpendTotals, toDisplay, type SpendingRow } from './spending'

const row = (o: Partial<SpendingRow>): SpendingRow => ({
  day: '2026-11-10',
  currency: 'DOP',
  category_id: null,
  category_name: null,
  source: 'expense',
  total: 0,
  ...o,
})

const DOP = { currency: 'DOP' as const, rate: 60 }

describe('dashboardWindow', () => {
  it('spans from the first day of the previous month to today', () => {
    expect(dashboardWindow(new Date(2026, 10, 27))).toEqual({
      from: '2026-10-01',
      to: '2026-11-27',
      monthStart: '2026-11-01',
      prevMonthStart: '2026-10-01',
    })
  })

  it('crosses the year boundary', () => {
    expect(dashboardWindow(new Date(2027, 0, 5)).from).toBe('2026-12-01')
  })
})

describe('toDisplay', () => {
  it('converts USD to DOP and back with the rate', () => {
    expect(toDisplay(10, 'USD', DOP)).toBe(600)
    expect(toDisplay(600, 'DOP', { currency: 'USD', rate: 60 })).toBe(10)
    expect(toDisplay(-5, 'DOP', DOP)).toBe(5)
  })
})

describe('monthSpendTotals', () => {
  it('sums every expense of the month (no page limit), converting currencies', () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => row({ day: `2026-11-${String(i + 2).padStart(2, '0')}`, total: 100 })),
      row({ currency: 'USD', total: 10 }),
      row({ day: '2026-10-20', total: 3000 }),
      row({ source: 'external_transfer', total: 999 }),
    ]
    expect(monthSpendTotals(rows, { monthStart: '2026-11-01', prevMonthStart: '2026-10-01' }, DOP)).toEqual({
      current: 1800,
      previous: 3000,
      savingsDeltaPct: 40,
      excluded: [],
      hasConverted: true,
    })
  })

  it('keeps hasConverted false when all current-month expenses are in the display currency', () => {
    const rows = [row({ day: '2026-11-05', currency: 'DOP', total: 500 })]
    expect(monthSpendTotals(rows, { monthStart: '2026-11-01', prevMonthStart: '2026-10-01' }, DOP)).toEqual({
      current: 500,
      previous: 0,
      savingsDeltaPct: null,
      excluded: [],
      hasConverted: false,
    })
  })
})

describe('categoryBreakdown', () => {
  it('groups this month by category, labels missing ones, keeps the top N', () => {
    const rows = [
      row({ category_name: 'Supermercado', total: 500 }),
      row({ category_name: 'Supermercado', total: 200 }),
      row({ category_name: null, total: 300 }),
      row({ category_name: 'Gym', currency: 'USD', total: 10 }),
      row({ category_name: 'Viejo', day: '2026-10-30', total: 9999 }),
    ]
    expect(categoryBreakdown(rows, '2026-11-01', DOP, 2)).toEqual([
      { name: 'Supermercado', total: 700 },
      { name: 'Gym', total: 600 },
    ])
  })

  // The label of "no category" is the client's (each language words it): here it is null.
  it('expenses without a category are grouped under null, not a Spanish label', () => {
    const rows = [row({ category_name: null, total: 300 }), row({ category_name: null, total: 50 })]
    expect(categoryBreakdown(rows, '2026-11-01', DOP)).toEqual([{ name: null, total: 350 }])
  })
})

// Without a real rate the other currency is never added 1:1 (owner's decision, 2026-11-30): it
// is left out of the total and reported, so the screen can say so.
describe('without an exchange rate', () => {
  const NO_RATE = { currency: 'DOP' as const, rate: null }
  const window = { monthStart: '2026-11-01', prevMonthStart: '2026-10-01' }

  it('the month total only adds the main currency and names what it left out', () => {
    const rows = [
      row({ total: 1000, currency: 'DOP' }),
      row({ total: 50, currency: 'USD' }),
    ]
    expect(monthSpendTotals(rows, window, NO_RATE)).toMatchObject({ current: 1000, excluded: ['USD'] })
  })

  it('with a rate nothing is left out', () => {
    expect(monthSpendTotals([row({ total: 50, currency: 'USD' })], window, DOP)).toMatchObject({ current: 3000, excluded: [] })
  })

  it('categories ignore the other currency instead of adding it as pesos', () => {
    const rows = [
      row({ total: 300, currency: 'DOP', category_name: 'Comida' }),
      row({ total: 40, currency: 'USD', category_name: 'Comida' }),
    ]
    expect(categoryBreakdown(rows, '2026-11-01', NO_RATE)).toEqual([{ name: 'Comida', total: 300 }])
  })
})

describe('categoryDistribution', () => {
  it('computes shares summing to 100 across the top N categories with lead flag and conversion state', () => {
    const rows = [
      row({ category_name: 'Alimentación', total: 5240 }),
      row({ category_name: 'Transporte', currency: 'USD', total: 70 }), // 4200 DOP
      row({ category_name: 'Servicios', total: 2653 }),
      row({ category_name: 'Ocio', total: 100 }),
    ]
    const result = categoryDistribution(rows, '2026-11-01', DOP, 3)
    expect(result.hasConverted).toBe(true)
    expect(result.excluded).toEqual([])
    expect(result.items).toHaveLength(3)
    expect(result.items[0]).toMatchObject({ name: 'Alimentación', total: 5240, isLead: true })
    expect(result.items[1]).toMatchObject({ name: 'Transporte', total: 4200, isLead: false })
    expect(result.items[2]).toMatchObject({ name: 'Servicios', total: 2653, isLead: false })
    expect(result.items.reduce((sum, item) => sum + item.sharePct, 0)).toBe(100)
  })

  it('gives 100% to a single category and reports excluded currencies without a rate', () => {
    const rows = [
      row({ category_name: 'Alimentación', total: 1200 }),
      row({ category_name: 'Transporte', currency: 'USD', total: 50 }),
    ]
    const result = categoryDistribution(rows, '2026-11-01', { currency: 'DOP', rate: null }, 3)
    expect(result).toEqual({
      items: [{ name: 'Alimentación', total: 1200, sharePct: 100, isLead: true }],
      excluded: ['USD'],
      hasConverted: false,
    })
  })
})
