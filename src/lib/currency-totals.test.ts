import { describe, expect, it } from 'vitest'
import { combineTotals, debtPart, netWorthEntries, type CombinedTotal, partitionNetWorthAccounts, typeEntries } from './currency-totals'

// "Tienes en total" (Inicio) in the person's main currency. Converting needs a real rate (DOP per
// USD): without one, currencies are never added 1:1, they are shown apart (owner's decision,
// 2026-11-30). The figures are display only; balances live in Postgres.

describe('combineTotals', () => {
  it('one currency only: its total, no rate needed and nothing approximate', () => {
    expect(combineTotals([{ currency: 'DOP', amount: 25000 }, { currency: 'DOP', amount: 500 }], 'DOP', null)).toEqual({
      kind: 'single',
      currency: 'DOP',
      total: 25500,
    })
  })

  it('two currencies with a rate: converted, approximate, and the other currency is named', () => {
    expect(combineTotals([{ currency: 'DOP', amount: 25000 }, { currency: 'USD', amount: 100 }], 'DOP', 60.5)).toEqual({
      kind: 'combined',
      currency: 'DOP',
      total: 31050,
      included: [{ currency: 'USD', amount: 100 }],
    })
    expect(combineTotals([{ currency: 'DOP', amount: 6050 }, { currency: 'USD', amount: 100 }], 'USD', 60.5)).toMatchObject({
      kind: 'combined',
      currency: 'USD',
      total: 200,
      included: [{ currency: 'DOP', amount: 6050 }],
    })
  })

  it('two currencies without a rate: never 1:1, each total apart, main currency first', () => {
    expect(combineTotals([{ currency: 'USD', amount: 100 }, { currency: 'DOP', amount: 25000 }], 'DOP', null)).toEqual({
      kind: 'separate',
      totals: [
        { currency: 'DOP', amount: 25000 },
        { currency: 'USD', amount: 100 },
      ],
    })
  })

  it('only the other currency, with a rate: converted to the main one', () => {
    expect(combineTotals([{ currency: 'USD', amount: 100 }], 'DOP', 60)).toMatchObject({ kind: 'combined', total: 6000 })
  })

  it('only the other currency, without a rate: shown in its own currency', () => {
    expect(combineTotals([{ currency: 'USD', amount: 100 }], 'DOP', null)).toEqual({
      kind: 'single',
      currency: 'USD',
      total: 100,
    })
  })

  it('no accounts: zero in the main currency', () => {
    expect(combineTotals([], 'USD', null)).toEqual({ kind: 'single', currency: 'USD', total: 0 })
  })
})

describe('netWorthEntries', () => {
  const accounts = [
    { type: 'savings', currency: 'DOP', current_balance: 25000 },
    { type: 'credit_card', currency: 'DOP', current_balance: -3000 },
    { type: 'credit_card', currency: 'USD', current_balance: 25 },
  ]

  it('without debts: only what is not a credit card', () => {
    expect(netWorthEntries(accounts, false)).toEqual([{ currency: 'DOP', amount: 25000 }])
  })

  it('with debts: card debt subtracts; money in favour on a card does not', () => {
    expect(netWorthEntries(accounts, true)).toEqual([
      { currency: 'DOP', amount: 25000 },
      { currency: 'DOP', amount: -3000 },
    ])
  })

  it('skips accounts marked include_in_net_worth: false (investments, earmarked savings, or cards)', () => {
    const mixed = [
      { id: '1', type: 'savings', currency: 'DOP', current_balance: 25000, include_in_net_worth: true },
      { id: '2', type: 'investment', currency: 'DOP', current_balance: 150000, include_in_net_worth: false },
      { id: '3', type: 'credit_card', currency: 'DOP', current_balance: -5000, include_in_net_worth: false },
      { id: '4', type: 'credit_card', currency: 'USD', current_balance: -80, linked_card_id: '3' },
      { id: '5', type: 'checking', currency: 'USD', current_balance: 200 },
    ]

    expect(netWorthEntries(mixed, false)).toEqual([
      { currency: 'DOP', amount: 25000 },
      { currency: 'USD', amount: 200 },
    ])
    expect(netWorthEntries(mixed, true)).toEqual([
      { currency: 'DOP', amount: 25000 },
      { currency: 'USD', amount: 200 },
    ])
  })
})

describe('partitionNetWorthAccounts', () => {
  it('partitions included and excluded accounts while following linked dual-card primaries', () => {
    const accounts = [
      { id: '1', type: 'savings', include_in_net_worth: true },
      { id: '2', type: 'investment', include_in_net_worth: false },
      { id: '3', type: 'credit_card', include_in_net_worth: false },
      { id: '4', type: 'credit_card', linked_card_id: '3', include_in_net_worth: true },
    ]
    const { included, excluded } = partitionNetWorthAccounts(accounts)
    expect(included.map((a) => a.id)).toEqual(['1'])
    expect(excluded.map((a) => a.id)).toEqual(['2', '3', '4'])
  })
})

describe('typeEntries', () => {
  const accounts = [
    { id: 's1', type: 'savings', currency: 'DOP', current_balance: 1000 },
    { id: 's2', type: 'savings', currency: 'USD', current_balance: '10.50' },
    { id: 's3', type: 'savings', currency: 'DOP', current_balance: 9999, include_in_net_worth: false },
    { id: 'c1', type: 'checking', currency: 'DOP', current_balance: 500 },
    { id: 'k1', type: 'cash', currency: null, current_balance: 200 },
    { id: 'cc', type: 'credit_card', currency: 'DOP', current_balance: -3000 },
  ]

  it('adds only the counted accounts of the asked types, each in its own currency', () => {
    expect(typeEntries(accounts, ['savings'])).toEqual([
      { currency: 'DOP', amount: 1000 },
      { currency: 'USD', amount: 10.5 },
    ])
  })

  it('checking and cash go together, and an account without currency is in pesos', () => {
    expect(combineTotals(typeEntries(accounts, ['checking', 'cash']), 'DOP', null)).toEqual({
      kind: 'single',
      currency: 'DOP',
      total: 700,
    })
  })
})

describe('debtPart', () => {
  it('gives what is owed and its share of what you have', () => {
    const assets = { kind: 'single', currency: 'DOP', total: 48250 } as const
    const net = { kind: 'single', currency: 'DOP', total: 38850 } as const
    expect(debtPart(assets, net)).toEqual({ share: 9400 / 48250, owed: 9400, currency: 'DOP' })
  })

  it('is empty without debts', () => {
    const t = { kind: 'single', currency: 'DOP', total: 100 } as const
    expect(debtPart(t, t)).toEqual({ share: 0, owed: 0, currency: 'DOP' })
  })

  it('is a full ring when you owe at least what you have', () => {
    const assets = { kind: 'single', currency: 'DOP', total: 1000 } as const
    const net = { kind: 'single', currency: 'DOP', total: -500 } as const
    expect(debtPart(assets, net).share).toBe(1)
    expect(debtPart({ kind: 'single', currency: 'DOP', total: 0 }, net).share).toBe(1)
  })

  it('draws nothing without a rate to put both in one figure', () => {
    const separate: CombinedTotal = { kind: 'separate', totals: [{ currency: 'DOP', amount: 10 }, { currency: 'USD', amount: 1 }] }
    const net = { kind: 'single', currency: 'DOP', total: 5 } as const
    expect(debtPart(separate, net)).toEqual({ share: 0, owed: 0, currency: null })
  })
})
