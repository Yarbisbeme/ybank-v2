import { describe, expect, it } from 'vitest'
import { accountForSide, arrivingAmount, cardSideOf, sidesOf } from './card-currency'

// T4c (doc 09 §3.2): in the movement form people pick the CARD, then the currency. The app
// saves to the matching account (the dollar side of a dual card is its own account).
const accounts = [
  { id: 'visa', currency: 'DOP', linked_card_id: null },
  { id: 'visa-usd', currency: 'USD', linked_card_id: 'visa' },
  { id: 'savings', currency: 'DOP', linked_card_id: null },
]

describe('sidesOf', () => {
  it('a dual card offers both currencies, primary first', () => {
    expect(sidesOf('visa', accounts)).toEqual([
      { side: 'primary', currency: 'DOP', accountId: 'visa' },
      { side: 'secondary', currency: 'USD', accountId: 'visa-usd' },
    ])
  })

  it('any other account has one currency: no selector', () => {
    expect(sidesOf('savings', accounts)).toHaveLength(1)
    expect(sidesOf('', accounts)).toEqual([])
  })
})

describe('cardSideOf (editing)', () => {
  it('a movement on the dollar side opens the card with USD chosen', () => {
    expect(cardSideOf('visa-usd', accounts)).toEqual({ cardId: 'visa', side: 'secondary' })
  })

  it('anything else opens as is', () => {
    expect(cardSideOf('visa', accounts)).toEqual({ cardId: 'visa', side: 'primary' })
    expect(cardSideOf('savings', accounts)).toEqual({ cardId: 'savings', side: 'primary' })
    expect(cardSideOf('', accounts)).toEqual({ cardId: '', side: 'primary' })
  })
})

describe('accountForSide (saving)', () => {
  it('USD on a dual card saves to its dollar side', () => {
    expect(accountForSide('visa', 'secondary', accounts)).toBe('visa-usd')
    expect(accountForSide('visa', 'primary', accounts)).toBe('visa')
  })

  it('a side that does not exist falls back to the account itself', () => {
    expect(accountForSide('savings', 'secondary', accounts)).toBe('savings')
  })
})

// What the destination receives for what leaves, at the rate (DOP per USD); the server
// applies the same conversion when saving. Shown as "Llega ≈".
describe('arrivingAmount', () => {
  it('pesos to dollars: amount / rate, to the cent', () => {
    expect(arrivingAmount(8400, 60, 'DOP', 'USD')).toBe(140)
    expect(arrivingAmount(1000, 58.47, 'DOP', 'USD')).toBe(17.1)
  })

  it('dollars to pesos: amount x rate', () => {
    expect(arrivingAmount(100, 60.5, 'USD', 'DOP')).toBe(6050)
  })

  it('same currency arrives as is', () => {
    expect(arrivingAmount(500, 60, 'DOP', 'DOP')).toBe(500)
  })
})
