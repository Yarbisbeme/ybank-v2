// "Primeros pasos" (owner approved 2026-12-08): five steps that make YBank fill itself. Each one
// ticks off from real data (getting_started_progress, in Postgres), never from a "Next" click.
// Only a step done since the person's last visit animates, once.

export const GETTING_STARTED_STEPS = ['accounts', 'emails', 'statement', 'move', 'style'] as const
export type GettingStartedStep = (typeof GETTING_STARTED_STEPS)[number]
export type GettingStartedProgress = Record<GettingStartedStep, boolean>

export interface GettingStartedInput {
  /** From the database; null when it could not be read (nothing is guessed then). */
  progress: GettingStartedProgress | null
  /** The steps that were done the last time the list was shown on this device; null = never shown. */
  lastSeen: GettingStartedStep[] | null
  /** The person hid the list ("Ocultar"). */
  hidden: boolean
}

export type GettingStartedView =
  | { kind: 'none' }
  | { kind: 'all-done' }
  | {
      kind: 'list'
      steps: { id: GettingStartedStep; done: boolean }[]
      doneCount: number
      total: number
      next: GettingStartedStep
      /** Done since the last visit: these animate once. */
      justDone: GettingStartedStep[]
    }

export function gettingStartedView({ progress, lastSeen, hidden }: GettingStartedInput): GettingStartedView {
  if (!progress || hidden) return { kind: 'none' }
  const done = GETTING_STARTED_STEPS.filter((id) => progress[id])
  // First time shown: whatever is done is simply done, nothing was "just" done in front of the person.
  const justDone = lastSeen ? done.filter((id) => !lastSeen.includes(id)) : []

  if (done.length === GETTING_STARTED_STEPS.length) {
    const seenAllDone = lastSeen !== null && GETTING_STARTED_STEPS.every((id) => lastSeen.includes(id))
    return seenAllDone ? { kind: 'none' } : { kind: 'all-done' }
  }

  return {
    kind: 'list',
    steps: GETTING_STARTED_STEPS.map((id) => ({ id, done: progress[id] })),
    doneCount: done.length,
    total: GETTING_STARTED_STEPS.length,
    next: GETTING_STARTED_STEPS.find((id) => !progress[id])!,
    justDone,
  }
}
