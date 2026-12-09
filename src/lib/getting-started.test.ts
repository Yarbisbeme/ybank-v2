import { describe, expect, it } from 'vitest'
import {
  GETTING_STARTED_STEPS,
  gettingStartedView,
  parseGettingStartedRow,
  withMark,
  type GettingStartedProgress,
} from './getting-started'

// "Primeros pasos" (owner 2026-12-09): four steps, ticked off by real data (getting_started_progress)
// or by hand (set_getting_started_mark). A step done for real cannot be unmarked.
// Scenarios: ybank-buzon/maquetas/tareas-ui-2026-12-09/escenarios.md.

const p = (done: Partial<GettingStartedProgress['real']> = {}, marked: GettingStartedProgress['marked'] = []): GettingStartedProgress => ({
  real: { move: false, emails: false, statement: false, style: false, ...done },
  marked,
})
const ALL = { move: true, emails: true, statement: true, style: true }

describe('GETTING_STARTED_STEPS', () => {
  it('keeps the approved order, without "accounts" (the onboarding already creates the main account)', () => {
    expect(GETTING_STARTED_STEPS).toEqual(['move', 'emails', 'statement', 'style'])
  })
})

describe('parseGettingStartedRow', () => {
  it('reads the real progress and the hand marks', () => {
    expect(parseGettingStartedRow({ accounts: true, move: true, emails: false, statement: null, style: false, marked: ['style'] }))
      .toEqual(p({ move: true }, ['style']))
  })

  it('ignores marks of steps that are no longer on the list, and duplicates', () => {
    expect(parseGettingStartedRow({ move: false, marked: ['accounts', 'emails', 'emails', 'nope'] })).toEqual(p({}, ['emails']))
  })

  it('an old row without "marked" still works', () => {
    expect(parseGettingStartedRow({ move: true })).toEqual(p({ move: true }))
  })

  it('no row: null (nothing is guessed)', () => {
    expect(parseGettingStartedRow(null)).toBeNull()
  })
})

describe('withMark', () => {
  it('marks and unmarks a step, keeping the order of the list', () => {
    expect(withMark(['style'], 'emails', true)).toEqual(['emails', 'style'])
    expect(withMark(['emails', 'style'], 'emails', false)).toEqual(['style'])
    expect(withMark(['emails'], 'emails', true)).toEqual(['emails'])
  })
})

describe('gettingStartedView', () => {
  it('a new person: 0 of 4, "Registra un movimiento" is next, nothing to animate', () => {
    const v = gettingStartedView({ progress: p(), lastSeen: null, hidden: false })
    expect(v).toMatchObject({ kind: 'list', doneCount: 0, total: 4, next: 'move', justDone: [] })
    expect(v.kind === 'list' && v.steps.map((s) => s.how)).toEqual([null, null, null, null])
  })

  it('a hand mark counts as done and says how; the next step skips it', () => {
    const v = gettingStartedView({ progress: p({}, ['move']), lastSeen: [], hidden: false })
    expect(v).toMatchObject({ kind: 'list', doneCount: 1, next: 'emails' })
    expect(v.kind === 'list' && v.steps[0]).toEqual({ id: 'move', done: true, how: 'marked' })
  })

  it('done for real wins over a hand mark (it cannot be unmarked)', () => {
    const v = gettingStartedView({ progress: p({ move: true }, ['move']), lastSeen: null, hidden: false })
    expect(v.kind === 'list' && v.steps[0]).toEqual({ id: 'move', done: true, how: 'real' })
  })

  it('first visit with steps already done: they show done, none animates', () => {
    const v = gettingStartedView({ progress: p({ move: true }, ['style']), lastSeen: null, hidden: false })
    expect(v.kind === 'list' && v.justDone).toEqual([])
  })

  it('a step done or marked since the last visit animates once', () => {
    const v = gettingStartedView({ progress: p({ move: true, emails: true }, ['style']), lastSeen: ['move'], hidden: false })
    expect(v.kind === 'list' && v.justDone).toEqual(['emails', 'style'])
  })

  it('nothing new since the last visit: nothing animates', () => {
    const v = gettingStartedView({ progress: p({ move: true }), lastSeen: ['move'], hidden: false })
    expect(v.kind === 'list' && v.justDone).toEqual([])
  })

  it('hidden by the person: not shown', () => {
    expect(gettingStartedView({ progress: p(), lastSeen: null, hidden: true })).toEqual({ kind: 'none' })
  })

  it('all four done (some by hand) while watching: the one-line "Listo"', () => {
    const v = gettingStartedView({ progress: p({ move: true, emails: true, statement: true }, ['style']), lastSeen: ['move', 'emails', 'statement'], hidden: false })
    expect(v).toEqual({ kind: 'all-done' })
  })

  it('all four done and already seen done: gone for good', () => {
    expect(gettingStartedView({ progress: p(ALL), lastSeen: [...GETTING_STARTED_STEPS], hidden: false })).toEqual({ kind: 'none' })
  })

  it('no progress could be read: nothing is guessed, nothing shown', () => {
    expect(gettingStartedView({ progress: null, lastSeen: null, hidden: false })).toEqual({ kind: 'none' })
  })
})
