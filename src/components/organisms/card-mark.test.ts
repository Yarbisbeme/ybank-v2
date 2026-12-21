import { describe, expect, it } from 'vitest'
import { cardMarkStyle } from './card-mark'

const flat = { id: 'a', color: '#3340c9', card_base: 'flat', card_finish: 'matte' }

describe('cardMarkStyle', () => {
  it('paints the mark like the card', () => {
    expect(cardMarkStyle('a', [flat])).not.toBeNull()
  })

  it('the dollar side of a two-currency card wears its card colours', () => {
    const usd = { id: 'u', linked_card_id: 'a', color: '#ff0000' }
    expect(cardMarkStyle('u', [flat, usd])).toEqual(cardMarkStyle('a', [flat, usd]))
  })

  it('falls back to the bank colour when the account has none', () => {
    const bank = { id: 'b', color: null, institution: { brand_color_primary: '#00a86b' } }
    expect(JSON.stringify(cardMarkStyle('b', [bank]))).toContain('#00a86b')
  })

  it('an unknown account has no mark colour', () => {
    expect(cardMarkStyle('x', [flat])).toBeNull()
    expect(cardMarkStyle('c', [{ id: 'c', color: null }])).toBeNull()
  })
})
