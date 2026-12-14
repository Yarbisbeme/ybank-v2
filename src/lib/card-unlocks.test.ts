import { describe, expect, it } from 'vitest'
import {
  canUseFreeColor,
  finishToSave,
  isFinishEarned,
  latestEarnedAt,
  newlyEarned,
  normalizeFreeHex,
  parseCardUnlocks,
} from './card-unlocks'

const earned = parseCardUnlocks({
  unlocked: { metal: '2026-12-10T12:00:00Z', holo: '2026-12-14T09:00:00Z' },
  progress: { steps: 4, steps_total: 4, goal_set: true, email_movements: 12, email_movements_needed: 20, pending_review: 2 },
})
const none = parseCardUnlocks({ unlocked: {}, progress: { steps: 2 } })

describe('card unlocks (plan step 8)', () => {
  it('reads the RPC answer and treats anything missing as not earned', () => {
    expect(parseCardUnlocks(null).unlocked).toEqual({})
    expect(parseCardUnlocks(null).progress.steps_total).toBe(4)
    expect(none.progress.steps).toBe(2)
    expect(none.progress.goal_set).toBe(false)
    expect(earned.progress.email_movements).toBe(12)
    expect(parseCardUnlocks({ unlocked: { metal: 5, other: 'x' } }).unlocked).toEqual({})
  })

  it('mate is always earned; metal and holo only when unlocked', () => {
    expect(isFinishEarned('mate', null)).toBe(true)
    expect(isFinishEarned('metal', none)).toBe(false)
    expect(isFinishEarned('metal', earned)).toBe(true)
    expect(isFinishEarned('holo', earned)).toBe(true)
  })

  it('a finish not earned is previewed but the card keeps the one it had', () => {
    expect(finishToSave('holo', 'mate', none)).toBe('mate')
    expect(finishToSave('metal', 'holo', none)).toBe('holo')
    // An imported card that already has holo keeps it.
    expect(finishToSave('holo', 'holo', none)).toBe('holo')
    expect(finishToSave('metal', 'mate', earned)).toBe('metal')
    expect(finishToSave('mate', 'holo', none)).toBe('mate')
  })

  it('free color only once earned', () => {
    expect(canUseFreeColor(earned)).toBe(false)
    expect(canUseFreeColor(parseCardUnlocks({ unlocked: { free_color: '2026-12-14T00:00:00Z' } }))).toBe(true)
  })

  it('"Nuevo" shows for keys earned after the last look', () => {
    expect(newlyEarned(earned, null)).toEqual(['metal', 'holo'])
    expect(newlyEarned(earned, '2026-12-12T00:00:00Z')).toEqual(['holo'])
    expect(newlyEarned(earned, '2026-12-14T09:00:00Z')).toEqual([])
    expect(latestEarnedAt(earned)).toBe('2026-12-14T09:00:00Z')
    expect(latestEarnedAt(none)).toBeNull()
  })

  it('normalizes a typed hex color', () => {
    expect(normalizeFreeHex('#1A2B3C')).toBe('#1a2b3c')
    expect(normalizeFreeHex(' 1a2b3c ')).toBe('#1a2b3c')
    expect(normalizeFreeHex('#abc')).toBeNull()
    expect(normalizeFreeHex('rojo')).toBeNull()
  })
})
