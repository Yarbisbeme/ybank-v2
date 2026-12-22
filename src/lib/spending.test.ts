import { describe, expect, it } from 'vitest'
import { categoryBreakdown, categoryDistribution, dashboardWindow, dayOutTotals, monthSpendTotals, paceBar, toDisplay, type SpendingRow } from './spending'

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
      prevSameDay: '2026-10-27',
    })
  })

  it('clamps "the same day last month" to the last day of a shorter month', () => {
    expect(dashboardWindow(new Date(2027, 2, 31)).prevSameDay).toBe('2027-02-28')
    expect(dashboardWindow(new Date(2027, 0, 5)).prevSameDay).toBe('2026-12-05')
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
    expect(monthSpendTotals(rows, { monthStart: '2026-11-01', prevMonthStart: '2026-10-01', prevSameDay: '2026-10-31' }, DOP)).toEqual({
      current: 1800,
      previous: 3000,
      previousFull: 3000,
      savingsDeltaPct: 40,
      excluded: [],
      hasConverted: true,
    })
  })

  it('keeps hasConverted false when all current-month expenses are in the display currency', () => {
    const rows = [row({ day: '2026-11-05', currency: 'DOP', total: 500 })]
    expect(monthSpendTotals(rows, { monthStart: '2026-11-01', prevMonthStart: '2026-10-01', prevSameDay: '2026-10-31' }, DOP)).toEqual({
      current: 500,
      previous: 0,
      previousFull: 0,
      savingsDeltaPct: null,
      excluded: [],
      hasConverted: false,
    })
  })
})

// "14% menos que al 7 de noviembre" must compare like with like: last month only up to the same
// day. Against the whole previous month almost every early month looked like a saving.
describe('monthSpendTotals compares with last month up to the same day', () => {
  const window = { monthStart: '2026-12-01', prevMonthStart: '2026-11-01', prevSameDay: '2026-11-07' }

  it('ignores what was spent last month after the same day', () => {
    const rows = [
      row({ day: '2026-12-03', total: 860 }),
      row({ day: '2026-11-05', total: 1000 }),
      row({ day: '2026-11-20', total: 9000 }),
    ]
    expect(monthSpendTotals(rows, window, DOP)).toMatchObject({ current: 860, previous: 1000, savingsDeltaPct: 14 })
  })

  it('counts the same day itself', () => {
    const rows = [row({ day: '2026-12-03', total: 500 }), row({ day: '2026-11-07', total: 1000 })]
    expect(monthSpendTotals(rows, window, DOP)).toMatchObject({ previous: 1000, savingsDeltaPct: 50 })
  })

  it('reports no saving when this month runs ahead of last month at the same point', () => {
    const rows = [
      row({ day: '2026-12-03', total: 2000 }),
      row({ day: '2026-11-05', total: 1000 }),
      row({ day: '2026-11-25', total: 30000 }),
    ]
    expect(monthSpendTotals(rows, window, DOP)).toMatchObject({ previous: 1000, savingsDeltaPct: null })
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
  const window = { monthStart: '2026-11-01', prevMonthStart: '2026-10-01', prevSameDay: '2026-10-31' }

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
    // The rest is one "Otros" part, so the bar adds up to the whole month.
    expect(result.items).toHaveLength(4)
    expect(result.items[0]).toMatchObject({ name: 'Alimentación', total: 5240, isLead: true, isOther: false })
    expect(result.items[1]).toMatchObject({ name: 'Transporte', total: 4200, isLead: false })
    expect(result.items[2]).toMatchObject({ name: 'Servicios', total: 2653, isLead: false })
    expect(result.items[3]).toMatchObject({ name: null, total: 100, isLead: false, isOther: true })
    expect(result.items.reduce((sum, item) => sum + item.total, 0)).toBe(5240 + 4200 + 2653 + 100)
    expect(result.items.reduce((sum, item) => sum + item.sharePct, 0)).toBe(100)
  })

  it('gives 100% to a single category and reports excluded currencies without a rate', () => {
    const rows = [
      row({ category_name: 'Alimentación', total: 1200 }),
      row({ category_name: 'Transporte', currency: 'USD', total: 50 }),
    ]
    const result = categoryDistribution(rows, '2026-11-01', { currency: 'DOP', rate: null }, 3)
    expect(result).toEqual({
      items: [{ name: 'Alimentación', total: 1200, sharePct: 100, isLead: true, isOther: false }],
      excluded: ['USD'],
      hasConverted: false,
    })
  })
})

// "Cómo va <mes>" (tablet and desktop): the bar is the whole of last month, the fill is this month
// so far and the mark is where last month was on the same day.
describe('monthSpendTotals also reports the whole of last month', () => {
  const window = { monthStart: '2026-12-01', prevMonthStart: '2026-11-01', prevSameDay: '2026-11-07' }

  it('adds every expense of last month, before and after the same day', () => {
    const rows = [
      row({ day: '2026-12-03', total: 860 }),
      row({ day: '2026-11-05', total: 1000 }),
      row({ day: '2026-11-30', total: 9000 }),
      row({ day: '2026-10-31', total: 777 }),
    ]
    expect(monthSpendTotals(rows, window, DOP)).toMatchObject({ previous: 1000, previousFull: 10000 })
  })

  it('leaves the other currency out of last month too when there is no rate', () => {
    const rows = [row({ day: '2026-11-05', total: 1000 }), row({ day: '2026-11-20', currency: 'USD', total: 50 })]
    expect(monthSpendTotals(rows, window, { currency: 'DOP', rate: null }).previousFull).toBe(1000)
  })
})

describe('paceBar', () => {
  it('fills up to this month and marks last month at the same day, over the whole of last month', () => {
    expect(paceBar({ current: 6590, previous: 7663, previousFull: 26450 })).toEqual({
      fillPct: 24.9,
      markPct: 29,
      overPct: 0,
      over: 0,
      passedWholeMonth: false,
    })
  })

  it('running ahead of last month: the fill goes past the mark', () => {
    const bar = paceBar({ current: 9000, previous: 7663, previousFull: 26450 })
    expect(bar?.fillPct).toBeGreaterThan(bar?.markPct ?? 100)
    expect(bar?.passedWholeMonth).toBe(false)
  })

  it('past the whole of last month: the bar becomes this month and its end is what went past', () => {
    expect(paceBar({ current: 30000, previous: 7663, previousFull: 26450 })).toMatchObject({
      fillPct: 100,
      // 26,450 of 30,000 is 88.2%: the last 11.8% went past last month.
      overPct: 11.8,
      over: 3550,
      // Last month at the same day, now measured against this month.
      markPct: 25.5,
      passedWholeMonth: true,
    })
  })

  it('exactly the whole of last month is not past it', () => {
    expect(paceBar({ current: 26450, previous: 7663, previousFull: 26450 })).toMatchObject({
      passedWholeMonth: false,
      overPct: 0,
      over: 0,
    })
  })

  it('nothing spent this month: empty bar, the mark stays', () => {
    expect(paceBar({ current: 0, previous: 7663, previousFull: 26450 })).toMatchObject({ fillPct: 0, markPct: 29 })
  })

  it('no spending last month: no bar (nothing to compare with)', () => {
    expect(paceBar({ current: 500, previous: 0, previousFull: 0 })).toBeNull()
  })
})

describe('dayOutTotals', () => {
  const r = (day: string, currency: string, total: number, source: SpendingRow['source'] = 'expense'): SpendingRow => ({
    day, currency, total, source, category_id: null, category_name: null,
  })

  it('adds up what went out each day, transfers to others left out', () => {
    const days = dayOutTotals([r('2026-12-20', 'DOP', 300), r('2026-12-20', 'DOP', 200), r('2026-12-20', 'DOP', 999, 'external_transfer')], { currency: 'DOP', rate: null })
    expect(days.get('2026-12-20')).toEqual({ total: 500, converted: false })
  })

  it('converts the other currency with a rate and says so', () => {
    const days = dayOutTotals([r('2026-12-20', 'USD', 10)], { currency: 'DOP', rate: 60 })
    expect(days.get('2026-12-20')).toEqual({ total: 600, converted: true })
  })

  it('without a rate the day is left out rather than shown short', () => {
    const days = dayOutTotals([r('2026-12-20', 'DOP', 300), r('2026-12-20', 'USD', 10)], { currency: 'DOP', rate: null })
    expect(days.has('2026-12-20')).toBe(false)
  })
})
