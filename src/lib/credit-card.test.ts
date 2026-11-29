import { describe, expect, it } from 'vitest'
import {
  availableCredit,
  cardDebt,
  cardFace,
  creditFaceFromSummary,
  primaryCardIdOf,
  visibleCards,
  type CardSummaryRow,
} from './credit-card'

describe('availableCredit', () => {
  it('is what is left of the limit', () => {
    expect(availableCredit(-15, 200)).toBe(185)
    expect(availableCredit(0, 200)).toBe(200)
    expect(availableCredit(10, 200)).toBe(210) // overpaid: credit in favour
  })

  it('is unknown without a limit', () => {
    expect(availableCredit(-15, null)).toBeNull()
    expect(availableCredit(-15, 0)).toBeNull()
  })
})

describe('cardDebt', () => {
  it('is the positive amount owed, never negative', () => {
    expect(cardDebt(-15)).toBe(15)
    expect(cardDebt(10)).toBe(0)
  })
})

describe('cardFace', () => {
  it('shows the available amount on credit cards with a limit', () => {
    expect(cardFace('credit_card', -15, 200)).toEqual({ amount: 185, caption: { debt: 15, limit: 200 } })
  })

  it('falls back to the balance for cards without a limit and for other accounts', () => {
    expect(cardFace('credit_card', -500, null)).toEqual({ amount: -500, caption: null })
    expect(cardFace('savings', 1200, 5000)).toEqual({ amount: 1200, caption: null })
  })
})

// A dual-currency card is two accounts (pesos + its dollar side, linked_card_id = the
// peso one). People must see ONE card (doc 09).
describe('dual-currency cards as one card', () => {
  const cards = [
    { id: 'dop', linked_card_id: null },
    { id: 'usd', linked_card_id: 'dop' },
    { id: 'savings', linked_card_id: null },
  ]

  it('hides the dollar side wherever cards are listed', () => {
    expect(visibleCards(cards).map((c) => c.id)).toEqual(['dop', 'savings'])
  })

  it('a link to the dollar side opens the card it belongs to', () => {
    expect(primaryCardIdOf('usd', cards)).toBe('dop')
    expect(primaryCardIdOf('dop', cards)).toBe('dop')
    expect(primaryCardIdOf('savings', cards)).toBe('savings')
    expect(primaryCardIdOf('unknown', cards)).toBe('unknown')
  })
})

describe('creditFaceFromSummary (what the card face shows)', () => {
  const row = (over: Partial<CardSummaryRow> = {}): CardSummaryRow => ({
    primary_id: 'dop',
    secondary_id: 'usd',
    currency: 'DOP',
    credit_limit: 120000,
    debt_primary: 12000,
    debt_secondary: 140,
    favor_primary: 0,
    favor_secondary: 0,
    available: 99600,
    used_percent: 17,
    ...over,
  })

  it('a card with a limit leads with what is left, approximate, and both debts below', () => {
    expect(creditFaceFromSummary(row(), true)).toEqual({
      kind: 'available',
      currency: 'DOP',
      available: 99600,
      debtPrimary: 12000,
      debtSecondary: 140,
      favorPrimary: 0,
      favorSecondary: 0,
      hasSecondary: true,
    })
  })

  it('money in favour is shown apart, never added to what is left', () => {
    const face = creditFaceFromSummary(row({ favor_secondary: 25, debt_secondary: 0 }), true)
    expect(face).toMatchObject({ kind: 'available', available: 99600, favorSecondary: 25 })
  })

  it('without a limit there is no "available": only the debt', () => {
    expect(creditFaceFromSummary(row({ credit_limit: null, available: null }), true)).toMatchObject({
      kind: 'debt',
      debtPrimary: 12000,
      debtSecondary: 140,
    })
  })

  it('without an exchange rate, dollar debt makes "available" unknowable: only the debts', () => {
    expect(creditFaceFromSummary(row(), false)).toMatchObject({ kind: 'debt' })
  })

  it('without dollar debt the rate does not matter', () => {
    expect(creditFaceFromSummary(row({ debt_secondary: 0 }), false)).toMatchObject({ kind: 'available' })
  })
})
