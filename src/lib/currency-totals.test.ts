import { describe, expect, it } from 'vitest'
import { combineTotals, netWorthEntries } from './currency-totals'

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
})
