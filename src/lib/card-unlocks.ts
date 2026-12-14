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
