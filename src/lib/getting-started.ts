// "Primeros pasos" (owner 2026-12-09): four steps that make YBank fill itself. A step is done when
// the person did it for real (getting_started_progress, in Postgres) or ticked it by hand
// (set_getting_started_mark); a step done for real cannot be unmarked. "Agrega tus cuentas" left
// the list: the onboarding already creates the main account, and importing a statement creates
// the others. Only a step done since the person's last visit animates, once.

export const GETTING_STARTED_STEPS = ['move', 'emails', 'statement', 'style'] as const
export type GettingStartedStep = (typeof GETTING_STARTED_STEPS)[number]

export interface GettingStartedProgress {
  /** Done for real, from the person's data. */
  real: Record<GettingStartedStep, boolean>
  /** Ticked by hand, in list order. */
  marked: GettingStartedStep[]
}

export type GettingStartedHow = 'real' | 'marked' | null

const isStep = (id: unknown): id is GettingStartedStep =>
  typeof id === 'string' && (GETTING_STARTED_STEPS as readonly string[]).includes(id)

const inListOrder = (ids: Iterable<GettingStartedStep>): GettingStartedStep[] => {
  const set = new Set(ids)
  return GETTING_STARTED_STEPS.filter((id) => set.has(id))
}

/** The row of getting_started_progress(); unknown steps and marks are ignored. */
export function parseGettingStartedRow(row: Record<string, unknown> | null | undefined): GettingStartedProgress | null {
  if (!row) return null
  const marked = Array.isArray(row.marked) ? inListOrder(row.marked.filter(isStep)) : []
  return {
    real: Object.fromEntries(GETTING_STARTED_STEPS.map((id) => [id, row[id] === true])) as GettingStartedProgress['real'],
    marked,
  }
}

/** The hand marks after ticking (on) or unticking a step. */
export function withMark(marked: GettingStartedStep[], id: GettingStartedStep, on: boolean): GettingStartedStep[] {
  return inListOrder(on ? [...marked, id] : marked.filter((m) => m !== id))
}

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
      steps: { id: GettingStartedStep; done: boolean; how: GettingStartedHow }[]
      doneCount: number
      total: number
      next: GettingStartedStep
      /** Done since the last visit: these animate once. */
      justDone: GettingStartedStep[]
    }

const howOf = (progress: GettingStartedProgress, id: GettingStartedStep): GettingStartedHow =>
  progress.real[id] ? 'real' : progress.marked.includes(id) ? 'marked' : null

/** The steps done for real or by hand, in list order. */
export function doneSteps(progress: GettingStartedProgress): GettingStartedStep[] {
  return GETTING_STARTED_STEPS.filter((id) => howOf(progress, id) !== null)
}

export function gettingStartedView({ progress, lastSeen, hidden }: GettingStartedInput): GettingStartedView {
  if (!progress || hidden) return { kind: 'none' }
  const done = doneSteps(progress)
  // First time shown: whatever is done is simply done, nothing was "just" done in front of the person.
  const justDone = lastSeen ? done.filter((id) => !lastSeen.includes(id)) : []

  if (done.length === GETTING_STARTED_STEPS.length) {
    const seenAllDone = lastSeen !== null && GETTING_STARTED_STEPS.every((id) => lastSeen.includes(id))
    return seenAllDone ? { kind: 'none' } : { kind: 'all-done' }
  }

  return {
    kind: 'list',
    steps: GETTING_STARTED_STEPS.map((id) => {
      const how = howOf(progress, id)
      return { id, done: how !== null, how }
    }),
    doneCount: done.length,
    total: GETTING_STARTED_STEPS.length,
    next: GETTING_STARTED_STEPS.find((id) => howOf(progress, id) === null)!,
    justDone,
  }
}
