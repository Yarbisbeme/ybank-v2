import { describe, expect, it } from 'vitest'
import {
  canUseFreeColor,
  FREE_SAT_MAX,
  freeFieldBackground,
  freePointFromHex,
  hexFromFreePoint,
  hexFromHsv,
  tryTargetAccount,
  unlockTab,
  unlocksToAnnounce,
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

describe('unlocksToAnnounce', () => {
  const unlocks = parseCardUnlocks({
    unlocked: { metal: '2026-12-10T10:00:00Z', holo: '2026-12-12T10:00:00Z', free_color: '2026-12-14T10:00:00Z' },
  })

  it('announces what was earned and not announced, in the editor order', () => {
    expect(unlocksToAnnounce(unlocks, null, [])).toEqual(['metal', 'holo', 'free_color'])
    expect(unlocksToAnnounce(unlocks, null, ['metal'])).toEqual(['holo', 'free_color'])
  })

  it('skips what the person already saw in the editor', () => {
    expect(unlocksToAnnounce(unlocks, '2026-12-13T00:00:00Z', [])).toEqual(['free_color'])
  })

  it('has nothing to say without unlocks', () => {
    expect(unlocksToAnnounce(null, null, [])).toEqual([])
    expect(unlocksToAnnounce(parseCardUnlocks({}), null, [])).toEqual([])
  })

  it('opens the free color on Color and the finishes on Acabado', () => {
    expect(unlockTab('free_color')).toBe('color')
    expect(unlockTab('metal')).toBe('acabado')
    expect(unlockTab('holo')).toBe('acabado')
  })
})

describe('free color field', () => {
  const sum = (hex: string) => [1, 3, 5].reduce((n, i) => n + parseInt(hex.slice(i, i + 2), 16), 0)
  const spread = (hex: string) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    return Math.max(...rgb) - Math.min(...rgb)
  }

  it('makes plain HSV colors', () => {
    expect(hexFromHsv(0, 1, 1)).toBe('#ff0000')
    expect(hexFromHsv(120, 1, 1)).toBe('#00ff00')
    expect(hexFromHsv(240, 0, 1)).toBe('#ffffff')
    expect(hexFromHsv(360, 1, 1)).toBe(hexFromHsv(0, 1, 1))
  })

  it('is lighter at the top and more vivid to the right', () => {
    const top = hexFromFreePoint({ hue: 200, x: 0.5, y: 0 })
    const bottom = hexFromFreePoint({ hue: 200, x: 0.5, y: 1 })
    expect(sum(top)).toBeGreaterThan(sum(bottom))
    expect(spread(hexFromFreePoint({ hue: 200, x: 1, y: 0.3 }))).toBeGreaterThan(
      spread(hexFromFreePoint({ hue: 200, x: 0.1, y: 0.3 })),
    )
  })

  it('never reaches neon, pure white or pure black', () => {
    const vivid = hexFromFreePoint({ hue: 120, x: 1, y: 0 })
    expect(vivid).not.toBe('#00ff00')
    expect(hexFromFreePoint({ hue: 0, x: 0, y: 0 })).not.toBe('#ffffff')
    expect(hexFromFreePoint({ hue: 0, x: 1, y: 1 })).not.toBe('#000000')
    // Out of the field is clamped to its edge.
    expect(hexFromFreePoint({ hue: 30, x: 2, y: -1 })).toBe(hexFromFreePoint({ hue: 30, x: 1, y: 0 }))
  })

  it('reads back the point it made', () => {
    for (const [hue, x, y] of [[10, 0.9, 0.2], [95, 0.5, 0.5], [210, 0.75, 0.7], [330, 0.3, 0.9]]) {
      const back = freePointFromHex(hexFromFreePoint({ hue, x, y }))
      expect(Math.abs(back.hue - hue)).toBeLessThanOrEqual(2)
      expect(Math.abs(back.x - x)).toBeLessThanOrEqual(0.02)
      expect(Math.abs(back.y - y)).toBeLessThanOrEqual(0.02)
    }
  })

  it('places a palette color inside the field, even when it is more vivid', () => {
    const ultramar = freePointFromHex('#1f4bff')
    expect(ultramar.x).toBeLessThanOrEqual(1)
    expect(ultramar.y).toBeGreaterThanOrEqual(0)
    expect(Math.abs(ultramar.hue - 229)).toBeLessThanOrEqual(2)
  })

  it('opens somewhere sensible for something that is not a color', () => {
    // A new card may have no color yet: the editor must still open.
    for (const value of ['rojo', null, undefined]) {
      const point = freePointFromHex(value)
      expect(point.x).toBeGreaterThan(0)
      expect(point.y).toBeGreaterThan(0)
    }
  })

  it('paints the field with the most vivid color it reaches', () => {
    expect(freeFieldBackground(0)).toContain(hexFromHsv(0, FREE_SAT_MAX, 1))
  })
})

describe('tryTargetAccount', () => {
  const accounts = [
    { id: 'usd-side', linked_card_id: 'dop' },
    { id: 'dop', linked_card_id: null },
    { id: 'main', linked_card_id: null },
  ]

  it('prefers the card in focus, then the main account', () => {
    expect(tryTargetAccount({ inFocus: 'dop', primary: 'main', accounts })).toBe('dop')
    expect(tryTargetAccount({ inFocus: null, primary: 'main', accounts })).toBe('main')
    expect(tryTargetAccount({ inFocus: 'gone', primary: 'gone-too', accounts })).toBe('dop')
  })

  it('has no card to open when there are none, so the notice has no «Probar»', () => {
    expect(tryTargetAccount({ inFocus: null, primary: null, accounts: [] })).toBeNull()
  })
})
