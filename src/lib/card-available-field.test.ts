import { describe, expect, it } from 'vitest'
import { availableFieldText, opensOverLimit, signedAvailableText } from './card-available-field'

describe('card available field', () => {
  it('shows the amount past the limit without its sign', () => {
    expect(availableFieldText('-5000', true)).toBe('5000')
    expect(availableFieldText('185', false)).toBe('185')
  })

  it('stores what was typed past the limit as a negative available', () => {
    expect(signedAvailableText('5000', true)).toBe('-5000')
    expect(signedAvailableText('5000.5', true)).toBe('-5000.5')
    expect(signedAvailableText('5000', false)).toBe('5000')
  })

  it('keeps an empty or zero amount as it is, so no "-" or "-0" reaches the save', () => {
    expect(signedAvailableText('', true)).toBe('')
    expect(signedAvailableText('0', true)).toBe('0')
    expect(signedAvailableText('0.', true)).toBe('0.')
  })

  it('opens past the limit only when the card already owes more than its limit', () => {
    expect(opensOverLimit(-1)).toBe(true)
    expect(opensOverLimit(0)).toBe(false)
    expect(opensOverLimit(185)).toBe(false)
    expect(opensOverLimit(null)).toBe(false)
  })
})
