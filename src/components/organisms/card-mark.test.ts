import { describe, expect, it } from 'vitest'
import { cardMarkPattern, cardMarkStyle, markAccountFor } from './card-mark'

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

describe('cardMarkPattern', () => {
  it('carries the card pattern in the card ink, softened for the mark', () => {
    const dots = { id: 'd', color: '#3340c9', custom_pattern: 'dots', card_shape_intensity: 1 }
    expect(cardMarkPattern('d', [dots])).toEqual({ shape: 'dots', ink: '#ffffff', opacity: 0.34 })
  })

  it('a solid card leaves the mark plain', () => {
    expect(cardMarkPattern('s', [{ id: 's', color: '#3340c9', custom_pattern: 'solid' }])).toBeNull()
  })

  it('with no pattern stored, the account type picks it, as on the card', () => {
    const card = { id: 'c', color: '#3340c9', custom_pattern: null, type: 'credit_card' }
    expect(cardMarkPattern('c', [card])?.shape).toBe('geo')
  })

  it('a light card draws its pattern in dark ink, lighter', () => {
    const light = { id: 'l', color: '#f4f3ef', card_base: 'flat', custom_pattern: 'lines' }
    const pattern = cardMarkPattern('l', [light])
    expect(pattern?.ink).not.toBe('#ffffff')
    expect(pattern?.opacity).toBeLessThan(0.34)
  })

  it('the dollar side of a two-currency card wears its card pattern', () => {
    const card = { id: 'a', color: '#3340c9', custom_pattern: 'waves' }
    const usd = { id: 'u', linked_card_id: 'a', color: '#ff0000', custom_pattern: 'dots' }
    expect(cardMarkPattern('u', [card, usd])?.shape).toBe('waves')
  })

  it('a mark without colour has no pattern', () => {
    expect(cardMarkPattern('x', [{ id: 'x', color: null, custom_pattern: 'dots' }])).toBeNull()
  })
})

describe('markAccountFor', () => {
  const checking = { id: 'c' }
  const savings = { id: 's' }
  const card = { id: 'k' }
  const usd = { id: 'u', linked_card_id: 'k' }
  const accounts = [checking, savings, card, usd]

  it('every movement keeps its own mark when no account is in focus', () => {
    expect(markAccountFor({ account_id: 'c' }, null, accounts)).toBe('c')
  })

  it('in one account, its own movements carry no mark', () => {
    expect(markAccountFor({ account_id: 'c' }, 'c', accounts)).toBeNull()
  })

  it('a transfer shows the other account, whichever way it goes', () => {
    expect(markAccountFor({ account_id: 'c', transfer_to_account_id: 's' }, 'c', accounts)).toBe('s')
    expect(markAccountFor({ account_id: 's', transfer_to_account_id: 'c' }, 'c', accounts)).toBe('s')
  })

  it('the dollar side of a two-currency card is the same card', () => {
    expect(markAccountFor({ account_id: 'u' }, 'k', accounts)).toBeNull()
    expect(markAccountFor({ account_id: 'k' }, 'u', accounts)).toBeNull()
    expect(markAccountFor({ account_id: 'c', transfer_to_account_id: 'u' }, 'k', accounts)).toBe('c')
  })
})
