import { describe, expect, it } from 'vitest'
import { HEIGHT_CHANGE_WINDOW_MS, shouldAnimateHeight } from './smooth-height'

// Cuentas on mobile: the panel takes its content's height. A change of account the person made
// animates that height; opening the page or a reload never does (animate changes, not presence).

describe('shouldAnimateHeight', () => {
  it('never on the first measure (the panel appearing)', () => {
    expect(shouldAnimateHeight({ firstMeasure: true, changedAt: 1000, now: 1100 })).toBe(false)
  })

  it('when the person switched account a moment ago', () => {
    expect(shouldAnimateHeight({ firstMeasure: false, changedAt: 1000, now: 1100 })).toBe(true)
    expect(shouldAnimateHeight({ firstMeasure: false, changedAt: 1000, now: 1000 + HEIGHT_CHANGE_WINDOW_MS })).toBe(true)
  })

  it('not when nobody switched account (data that arrives late, a refetch)', () => {
    expect(shouldAnimateHeight({ firstMeasure: false, changedAt: null, now: 5000 })).toBe(false)
    expect(shouldAnimateHeight({ firstMeasure: false, changedAt: 1000, now: 1001 + HEIGHT_CHANGE_WINDOW_MS })).toBe(false)
  })
})
