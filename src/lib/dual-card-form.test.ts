import { describe, expect, it } from 'vitest'
import { estimatedPrimaryDebt, linkableDollarCards } from './dual-card-form'

// T4d (doc 09 §3.1): creating and editing a card with a dollar balance in one form.

describe('linkableDollarCards', () => {
  const accounts = [
    { id: 'visa', type: 'credit_card', currency: 'DOP', is_active: true, linked_card_id: null },
    { id: 'visa-us', type: 'credit_card', currency: 'USD', is_active: true, linked_card_id: null },
    { id: 'linked-us', type: 'credit_card', currency: 'USD', is_active: true, linked_card_id: 'other' },
    { id: 'archived-us', type: 'credit_card', currency: 'USD', is_active: false, linked_card_id: null },
    { id: 'savings-us', type: 'savings', currency: 'USD', is_active: true, linked_card_id: null },
    { id: 'other', type: 'credit_card', currency: 'USD', is_active: true, linked_card_id: null },
  ]

  it('active credit cards in the other currency that are not part of another dual card', () => {
    // "other" is itself a primary (linked-us points to it): it cannot become a side.
    expect(linkableDollarCards('visa', 'DOP', accounts).map((a) => a.id)).toEqual(['visa-us'])
  })

  it('a new card (no id yet) can link the same ones', () => {
    expect(linkableDollarCards(null, 'DOP', accounts).map((a) => a.id)).toEqual(['visa-us'])
  })
})

describe('estimatedPrimaryDebt (shown as "≈", the DB computes the real one)', () => {
  it('limit - available - dollar debt x rate, never negative', () => {
    expect(estimatedPrimaryDebt({ limit: 100000, available: 80000, debtSecondary: 100, rate: 60 })).toBe(14000)
    expect(estimatedPrimaryDebt({ limit: 100000, available: 100000, debtSecondary: 0, rate: 60 })).toBe(0)
  })

  it('unknown without a limit or, with dollar debt, without a rate', () => {
    expect(estimatedPrimaryDebt({ limit: null, available: 0, debtSecondary: 0, rate: 60 })).toBeNull()
    expect(estimatedPrimaryDebt({ limit: 1000, available: 500, debtSecondary: 10, rate: null })).toBeNull()
  })
})
