import { describe, expect, it, vi } from 'vitest'
import { settingsCurrencySummary, waitingForRate } from './currency-totals'
import { previewCreditFace, type CreditFace } from './credit-card'

vi.mock('@/shared/supabase/browser', () => ({ getSupabaseBrowserClient: () => ({}) }))
vi.mock('@/lib/queries/reads', () => ({ fetchRateQuote: vi.fn() }))

// "Verdad de los datos" (approved scenarios, 15 Dec): every screen shows the same money, and a
// placeholder never passes for a missing rate.

describe('waitingForRate (A3)', () => {
  it('no rate yet and the ask has not failed: wait, do not say "Falta tasa"', () => {
    expect(waitingForRate(true, false, false)).toBe(true)
  })
  it('the ask failed and nothing is stored: "Falta tasa" is the truth', () => {
    expect(waitingForRate(true, false, true)).toBe(false)
  })
  it('a stored rate is used at once, even while the new one loads', () => {
    expect(waitingForRate(true, true, false)).toBe(false)
  })
  it('only pesos (no rate needed): never waits', () => {
    expect(waitingForRate(false, false, false)).toBe(false)
  })
})

describe('persistedYBankState (A3)', () => {
  it('keeps the last good rate with its date, not the loading flags', async () => {
    const { persistedYBankState } = await import('@/store/useYBankStore')
    const rate = { rate: 60.5, baseRate: 60, margin: 0.5, operation: 'sell', institutionName: 'Banco Popular', rateDate: '2026-12-15' }
    const kept = persistedYBankState({
      currency: 'DOP',
      preferredAccountId: 'acc-1',
      preferredRate: rate,
      isCalculatingRate: true,
      rateUnavailable: true,
      setCurrency: () => {},
      updateRateContext: async () => {},
    } as never)
    expect(kept).toEqual({ currency: 'DOP', preferredAccountId: 'acc-1', preferredRate: rate })
  })
})

const accounts = [
  { id: 'a', type: 'savings', currency: 'DOP', current_balance: 25000 },
  { id: 'b', type: 'savings', currency: 'USD', current_balance: 100 },
  { id: 'c', type: 'checking', currency: 'DOP', current_balance: 5000, include_in_net_worth: false },
  { id: 'card', type: 'credit_card', currency: 'DOP', current_balance: -3000 },
  { id: 'card-usd', type: 'credit_card', currency: 'USD', current_balance: -20, linked_card_id: 'card' },
]

describe('settingsCurrencySummary (A4)', () => {
  it('is Inicio without debts: accounts left out stay out, cards do not count', () => {
    const { total, dopTotal, usdTotal } = settingsCurrencySummary(accounts, 'DOP', 60)
    expect(total).toEqual({ kind: 'combined', currency: 'DOP', total: 31000, included: [{ currency: 'USD', amount: 100 }] })
    expect(dopTotal).toBe(25000)
    expect(usdTotal).toBe(100)
  })
  it('without a rate the currencies stay apart, never added 1:1', () => {
    expect(settingsCurrencySummary(accounts, 'DOP', null).total.kind).toBe('separate')
  })
})

const face: CreditFace = {
  kind: 'available',
  available: 7000,
  currency: 'DOP',
  debtPrimary: 2000,
  debtSecondary: 15,
  favorPrimary: 0,
  favorSecondary: 0,
  hasSecondary: true,
}

describe('previewCreditFace (A5)', () => {
  it('untouched: the same face as in Cuentas, both debts', () => {
    expect(previewCreditFace(face, 7000, 0)).toBe(face)
  })
  it('a lower available raises the peso debt by the same amount; the dollar debt stays', () => {
    expect(previewCreditFace(face, 6500, 500)).toMatchObject({ available: 6500, debtPrimary: 2500, debtSecondary: 15 })
  })
  it('a higher limit moves only the available', () => {
    expect(previewCreditFace(face, 9000, 0)).toMatchObject({ available: 9000, debtPrimary: 2000 })
  })
  it('the peso debt never goes below zero', () => {
    expect(previewCreditFace(face, 10000, -3000)).toMatchObject({ debtPrimary: 0 })
  })
  it('no summary yet, or a face without available: left as it is', () => {
    expect(previewCreditFace(null, 100, 0)).toBeNull()
    const debt: CreditFace = { ...face, kind: 'debt' } as CreditFace
    expect(previewCreditFace(debt, 100, 0)).toBe(debt)
  })
})
