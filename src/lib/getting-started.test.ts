import { describe, expect, it } from 'vitest'
import {
  GETTING_STARTED_STEPS,
  gettingStartedView,
  type GettingStartedProgress,
} from './getting-started'

// "Primeros pasos" (owner approved 2026-12-08): five steps that tick themselves off from real data
// (getting_started_progress). Scenarios: ybank-buzon/maquetas/guia-primeros-pasos/escenarios.md.

const none: GettingStartedProgress = { accounts: false, emails: false, statement: false, move: false, style: false }
const all: GettingStartedProgress = { accounts: true, emails: true, statement: true, move: true, style: true }

describe('GETTING_STARTED_STEPS', () => {
  it('keeps the approved order', () => {
    expect(GETTING_STARTED_STEPS).toEqual(['accounts', 'emails', 'statement', 'move', 'style'])
  })
})

describe('gettingStartedView', () => {
  it('a new person: 0 of 5, the first step is next, nothing to animate', () => {
    const v = gettingStartedView({ progress: none, lastSeen: null, hidden: false })
    expect(v).toMatchObject({ kind: 'list', doneCount: 0, total: 5, next: 'accounts', justDone: [] })
    expect(v.kind === 'list' && v.steps.map((s) => s.done)).toEqual([false, false, false, false, false])
  })

  it('the next step is the first pending one, in order', () => {
    const v = gettingStartedView({ progress: { ...none, accounts: true, move: true }, lastSeen: null, hidden: false })
    expect(v).toMatchObject({ kind: 'list', doneCount: 2, next: 'emails' })
  })

  it('first visit with steps already done: they show done, none animates', () => {
    const v = gettingStartedView({ progress: { ...none, accounts: true }, lastSeen: null, hidden: false })
    expect(v.kind === 'list' && v.justDone).toEqual([])
  })

  it('a step done since the last visit animates once', () => {
    const v = gettingStartedView({ progress: { ...none, accounts: true, emails: true }, lastSeen: ['accounts'], hidden: false })
    expect(v.kind === 'list' && v.justDone).toEqual(['emails'])
  })

  it('nothing new since the last visit: nothing animates', () => {
    const v = gettingStartedView({ progress: { ...none, accounts: true }, lastSeen: ['accounts'], hidden: false })
    expect(v.kind === 'list' && v.justDone).toEqual([])
  })

  it('hidden by the person: not shown', () => {
    expect(gettingStartedView({ progress: none, lastSeen: null, hidden: true })).toEqual({ kind: 'none' })
  })

  it('all five done while watching (last visit had fewer): the one-line "Listo"', () => {
    const v = gettingStartedView({ progress: all, lastSeen: ['accounts', 'emails', 'statement', 'move'], hidden: false })
    expect(v).toEqual({ kind: 'all-done' })
  })

  it('all five done and already seen done: gone for good', () => {
    expect(gettingStartedView({ progress: all, lastSeen: [...GETTING_STARTED_STEPS], hidden: false })).toEqual({ kind: 'none' })
  })

  it('no progress could be read: nothing is guessed, nothing shown', () => {
    expect(gettingStartedView({ progress: null, lastSeen: null, hidden: false })).toEqual({ kind: 'none' })
  })
})
