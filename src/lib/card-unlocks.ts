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

// The free color is chosen with two sliders (owner 2026-12-17): the hue around the wheel and how
// light or dark it is. Saturation stays fixed so every pick reads as a card color, not a neon.
const FREE_SATURATION = 0.6
const LIGHTEST = 0.85
const DARKEST = 0.15

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** Hue 0–360 and tone 0 (lightest) to 100 (darkest) → "#rrggbb". */
export function hexFromHueTone(hue: number, tone: number): string {
  const h = ((hue % 360) + 360) % 360
  const l = LIGHTEST - (clamp(tone, 0, 100) / 100) * (LIGHTEST - DARKEST)
  const c = (1 - Math.abs(2 * l - 1)) * FREE_SATURATION
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  const byte = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0')
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

/** "#rrggbb" → the closest hue and tone, so the sliders start where the card's color is. */
export function hueToneFromHex(hex: string | null | undefined): { hue: number; tone: number } {
  const value = hex ? normalizeFreeHex(hex) : null
  if (!value) return { hue: 0, tone: 50 }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  let hue = 0
  if (d > 0) {
    if (max === r) hue = 60 * (((g - b) / d) % 6)
    else if (max === g) hue = 60 * ((b - r) / d + 2)
    else hue = 60 * ((r - g) / d + 4)
  }
  const tone = ((LIGHTEST - clamp(l, DARKEST, LIGHTEST)) / (LIGHTEST - DARKEST)) * 100
  return { hue: Math.round((hue + 360) % 360), tone: Math.round(tone) }
}
