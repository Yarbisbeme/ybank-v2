/**
 * Card finishes earned with achievements (plan step 8). Postgres decides what is earned
 * (refresh_card_unlocks writes profiles.card_unlocks and never takes a key back); this reads its
 * answer and decides what the card form shows and saves.
 */
import type { CardFinish } from '@/components/organisms/y-card'

export type CardUnlockKey = 'metal' | 'holo' | 'free_color'

export interface CardUnlockProgress {
  steps: number
  steps_total: number
  goal_set: boolean
  email_movements: number
  email_movements_needed: number
  pending_review: number
}

export interface CardUnlocks {
  /** Key → when it was earned (ISO). */
  unlocked: Partial<Record<CardUnlockKey, string>>
  progress: CardUnlockProgress
}

const EMPTY_PROGRESS: CardUnlockProgress = {
  steps: 0,
  steps_total: 4,
  goal_set: false,
  email_movements: 0,
  email_movements_needed: 20,
  pending_review: 0,
}

const KEYS: CardUnlockKey[] = ['metal', 'holo', 'free_color']

const toNumber = (value: unknown, fallback: number): number => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** Reads the RPC's JSON defensively: anything missing reads as not earned. */
export function parseCardUnlocks(json: unknown): CardUnlocks {
  const root = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const rawUnlocked = (root.unlocked && typeof root.unlocked === 'object' ? root.unlocked : {}) as Record<string, unknown>
  const rawProgress = (root.progress && typeof root.progress === 'object' ? root.progress : {}) as Record<string, unknown>
  const unlocked: CardUnlocks['unlocked'] = {}
  for (const key of KEYS) {
    const at = rawUnlocked[key]
    if (typeof at === 'string' && at) unlocked[key] = at
  }
  return {
    unlocked,
    progress: {
      steps: toNumber(rawProgress.steps, EMPTY_PROGRESS.steps),
      steps_total: toNumber(rawProgress.steps_total, EMPTY_PROGRESS.steps_total),
      goal_set: rawProgress.goal_set === true,
      email_movements: toNumber(rawProgress.email_movements, EMPTY_PROGRESS.email_movements),
      email_movements_needed: toNumber(rawProgress.email_movements_needed, EMPTY_PROGRESS.email_movements_needed),
      pending_review: toNumber(rawProgress.pending_review, EMPTY_PROGRESS.pending_review),
    },
  }
}

/** Mate is always there; metal and holo are earned. */
export function isFinishEarned(finish: CardFinish, unlocks: CardUnlocks | null | undefined): boolean {
  if (finish === 'mate') return true
  return Boolean(unlocks?.unlocked[finish])
}

/**
 * The finish that is saved. A finish not yet earned can be previewed but not kept: the card keeps
 * the finish it already had (a card made with a finish before step 8, or by the import, keeps it).
 */
export function finishToSave(
  chosen: CardFinish,
  current: CardFinish,
  unlocks: CardUnlocks | null | undefined,
): CardFinish {
  if (chosen === current || isFinishEarned(chosen, unlocks)) return chosen
  return current
}

/** Whether a color outside the palette may be saved. */
export function canUseFreeColor(unlocks: CardUnlocks | null | undefined): boolean {
  return Boolean(unlocks?.unlocked.free_color)
}

/** Keys earned after the last time the person saw the finishes (for the "Nuevo" badge). */
export function newlyEarned(unlocks: CardUnlocks | null | undefined, lastSeen: string | null): CardUnlockKey[] {
  if (!unlocks) return []
  const seen = lastSeen ? Date.parse(lastSeen) : Number.NEGATIVE_INFINITY
  return KEYS.filter((key) => {
    const at = unlocks.unlocked[key]
    return at ? Date.parse(at) > seen : false
  })
}

/** The latest time any key was earned, to remember as seen. */
export function latestEarnedAt(unlocks: CardUnlocks | null | undefined): string | null {
  if (!unlocks) return null
  const times = KEYS.map((key) => unlocks.unlocked[key]).filter((at): at is string => Boolean(at))
  if (times.length === 0) return null
  return times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b))
}

const HEX6 = /^#[0-9a-f]{6}$/i

/** A free color as typed: "#1a2b3c" or "1a2b3c" → "#1a2b3c"; anything else → null. */
export function normalizeFreeHex(input: string): string | null {
  const value = input.trim().startsWith('#') ? input.trim() : `#${input.trim()}`
  return HEX6.test(value) ? value.toLowerCase() : null
}

/**
 * What to announce once on this device (audit M13): earned since the person last looked at the
 * finishes and not announced here before, in the order the editor lists them.
 */
export function unlocksToAnnounce(
  unlocks: CardUnlocks | null | undefined,
  lastSeen: string | null,
  announced: readonly string[],
): CardUnlockKey[] {
  return newlyEarned(unlocks, lastSeen).filter((key) => !announced.includes(key))
}

/**
 * The card «Probar» opens: the one the person is looking at, else their main account, else the
 * first card that is not the second side of a dual card. None when there are no cards.
 */
export function tryTargetAccount(input: {
  inFocus: string | null
  primary: string | null | undefined
  accounts: { id: string; linked_card_id?: string | null }[]
}): string | null {
  const has = (id: string | null | undefined): id is string => Boolean(id) && input.accounts.some((a) => a.id === id)
  if (has(input.inFocus)) return input.inFocus
  if (has(input.primary)) return input.primary
  return (input.accounts.find((a) => !a.linked_card_id) ?? input.accounts[0])?.id ?? null
}

/** The editor tab where an earned key can be tried. */
export function unlockTab(key: CardUnlockKey): 'acabado' | 'color' {
  return key === 'free_color' ? 'color' : 'acabado'
}

// The free color is chosen like in an image editor (owner 2026-12-20): a field for how vivid
// (across) and how light (down) it is, and a hue strip beside it. The field stops short of the
// extremes so every pick still reads as a card color: never a neon, never pure white or black.
export const FREE_SAT_MAX = 0.8
export const FREE_VALUE_MAX = 0.95
export const FREE_VALUE_MIN = 0.18

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** A point of the free color: hue 0–360, x 0 (grey) to 1 (vivid), y 0 (light) to 1 (dark). */
export interface FreeColorPoint {
  hue: number
  x: number
  y: number
}

const byte = (v: number) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0')

/** Plain HSV (s and v 0–1) → "#rrggbb". */
export function hexFromHsv(hue: number, s: number, v: number): string {
  const h = ((hue % 360) + 360) % 360
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return `#${byte(r + m)}${byte(g + m)}${byte(b + m)}`
}

/** A point of the free-color field → "#rrggbb". */
export function hexFromFreePoint({ hue, x, y }: FreeColorPoint): string {
  const s = clamp(x, 0, 1) * FREE_SAT_MAX
  const v = FREE_VALUE_MAX - clamp(y, 0, 1) * (FREE_VALUE_MAX - FREE_VALUE_MIN)
  return hexFromHsv(hue, s, v)
}

/** "#rrggbb" → its closest point in the field, so the picker opens on the card's color. */
export function freePointFromHex(hex: string | null | undefined): FreeColorPoint {
  const value = hex ? normalizeFreeHex(hex) : null
  if (!value) return { hue: 0, x: 0.75, y: 0.4 }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let hue = 0
  if (d > 0) {
    if (max === r) hue = 60 * (((g - b) / d) % 6)
    else if (max === g) hue = 60 * ((b - r) / d + 2)
    else hue = 60 * ((r - g) / d + 4)
  }
  const s = max === 0 ? 0 : d / max
  return {
    hue: Math.round((hue + 360) % 360),
    x: clamp(s / FREE_SAT_MAX, 0, 1),
    y: clamp((FREE_VALUE_MAX - max) / (FREE_VALUE_MAX - FREE_VALUE_MIN), 0, 1),
  }
}

/**
 * The field's paint for a hue: white to the most vivid color across, then the dark that the
 * lowest row reaches laid over it. Both layers are linear in HSV, so what the eye sees under the
 * finger is the color that is saved.
 */
export function freeFieldBackground(hue: number): string {
  const top = (1 - FREE_VALUE_MAX).toFixed(3)
  const bottom = (1 - FREE_VALUE_MIN).toFixed(3)
  return [
    `linear-gradient(to bottom, rgb(0 0 0 / ${top}), rgb(0 0 0 / ${bottom}))`,
    `linear-gradient(to right, #ffffff, ${hexFromHsv(hue, FREE_SAT_MAX, 1)})`,
  ].join(', ')
}
