import { describe, expect, it } from 'vitest'
import { creditRailRows, type CreditRailCard } from './credit-rail'

const TODAY = '2026-12-07'

const card = (o: Partial<CreditRailCard>): CreditRailCard => ({
  id: 'c1',
  name: 'Clásica',
  color: '#1f4bff',
  currency: 'DOP',
  cutoffDay: 15,
  balance: 0,
  secondary: null,
  ...o,
})

const cycle = (next: string, last = '2026-11-15') => ({ next_cutoff: next, last_cutoff: last })

describe('creditRailRows', () => {
  it('one row per card: what is owed per currency and the days to its cutoff', () => {
    const rows = creditRailRows(
      [card({ id: 'lafise', name: 'Clásica LAFISE', secondary: { currency: 'USD', balance: -240 } })],
      new Map([['lafise', { debt_primary: 18970.5, debt_secondary: 240 }]]),
      new Map([['lafise', cycle('2026-12-15')]]),
      TODAY,
    )
    expect(rows).toEqual([
      {
        id: 'lafise',
        name: 'Clásica LAFISE',
        color: '#1f4bff',
        debts: [
          { currency: 'DOP', amount: 18970.5 },
          { currency: 'USD', amount: 240 },
        ],
        cutoff: { kind: 'days', days: 8 },
      },
    ])
  })

  it('orders by the nearest cutoff; cards without a cutoff day go last', () => {
    const rows = creditRailRows(
      [
        card({ id: 'none', name: 'A sin corte', cutoffDay: null }),
        card({ id: 'far', name: 'B lejos', cutoffDay: 22 }),
        card({ id: 'near', name: 'C cerca', cutoffDay: 15 }),
      ],
      new Map(),
      new Map([
        ['far', cycle('2026-12-22')],
        ['near', cycle('2026-12-15')],
      ]),
      TODAY,
    )
    expect(rows.map((r) => r.id)).toEqual(['near', 'far', 'none'])
  })

  it('a currency with nothing owed is not shown (no "· USD 0.00")', () => {
    const [row] = creditRailRows(
      [card({ secondary: { currency: 'USD', balance: 0 } })],
      new Map([['c1', { debt_primary: 16000, debt_secondary: 0 }]]),
      new Map([['c1', cycle('2026-12-15')]]),
      TODAY,
    )
    expect(row.debts).toEqual([{ currency: 'DOP', amount: 16000 }])
  })

  it('nothing owed at all: no debts (the screen says "Sin deuda")', () => {
    const [row] = creditRailRows(
      [card({})],
      new Map([['c1', { debt_primary: 0, debt_secondary: 0 }]]),
      new Map([['c1', cycle('2026-12-15')]]),
      TODAY,
    )
    expect(row.debts).toEqual([])
  })

  it('before its summary loads, the debt comes from the balances (never invented)', () => {
    const [row] = creditRailRows(
      [card({ balance: -500, secondary: { currency: 'USD', balance: -10 } })],
      new Map(),
      new Map([['c1', cycle('2026-12-15')]]),
      TODAY,
    )
    expect(row.debts).toEqual([
      { currency: 'DOP', amount: 500 },
      { currency: 'USD', amount: 10 },
    ])
  })

  it('no cutoff day: "none", never a made-up countdown', () => {
    const [row] = creditRailRows([card({ cutoffDay: null })], new Map(), new Map(), TODAY)
    expect(row.cutoff).toEqual({ kind: 'none' })
  })

  it('on the cutoff day the database already counts it as the last cutoff: "today"', () => {
    const [row] = creditRailRows(
      [card({ cutoffDay: 7 })],
      new Map(),
      new Map([['c1', cycle('2027-01-07', TODAY)]]),
      TODAY,
    )
    expect(row.cutoff).toEqual({ kind: 'today' })
  })

  it('cycle not loaded yet: "unknown" (the screen shows nothing yet)', () => {
    const [row] = creditRailRows([card({})], new Map(), new Map(), TODAY)
    expect(row.cutoff).toEqual({ kind: 'unknown' })
  })

  it('counts days across the year boundary', () => {
    const [row] = creditRailRows(
      [card({ cutoffDay: 3 })],
      new Map(),
      new Map([['c1', cycle('2027-01-03', '2026-12-03')]]),
      '2026-12-30',
    )
    expect(row.cutoff).toEqual({ kind: 'days', days: 4 })
  })
})
