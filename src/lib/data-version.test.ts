import { describe, expect, it } from 'vitest'
import { versionMoved } from './data-version'

describe('versionMoved', () => {
  it('the first value only sets the baseline', () => {
    expect(versionMoved(undefined, '2026-11-30T10:00:00Z')).toBe(false)
    expect(versionMoved(undefined, null)).toBe(false)
  })

  it('refreshes when the version changes, in either direction', () => {
    expect(versionMoved('2026-11-30T10:00:00Z', '2026-11-30T10:05:00Z')).toBe(true)
    // A restored cache can be newer than a clock-skewed server value: any change refreshes.
    expect(versionMoved('2026-11-30T10:05:00Z', '2026-11-30T10:00:00Z')).toBe(true)
    expect(versionMoved(null, '2026-11-30T10:00:00Z')).toBe(true)
  })

  it('does nothing while the version stays the same or is not known yet', () => {
    expect(versionMoved('2026-11-30T10:00:00Z', '2026-11-30T10:00:00Z')).toBe(false)
    expect(versionMoved(null, null)).toBe(false)
    expect(versionMoved('2026-11-30T10:00:00Z', undefined)).toBe(false)
  })
})
