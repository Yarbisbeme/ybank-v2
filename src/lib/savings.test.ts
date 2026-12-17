import { describe, expect, it } from 'vitest'
import { goalPresets, savingsView } from './savings'

const row = (saved: number | string | null, goal: number | string | null) => ({
  month: '2026-12-01',
  currency: 'DOP',
  income: null,
  spent: null,
  saved,
  goal,
})

describe('savingsView', () => {
  it('asks for a goal when there is none', () => {
    expect(savingsView(row(5000, 0))).toEqual({ kind: 'no_goal' })
    expect(savingsView(null)).toEqual({ kind: 'no_goal' })
  })

  it('has no figure when two currencies cannot be added (no rate)', () => {
    expect(savingsView(row(null, 15000))).toEqual({ kind: 'no_rate', goal: 15000 })
  })

  it('measures the month against the goal (RD$9,000 of RD$15,000 is 60%)', () => {
    expect(savingsView(row('9000', '15000'))).toEqual({ kind: 'progress', saved: 9000, goal: 15000, pct: 60, met: false, left: 6000, approx: false })
  })

  it('dollars converted at today\'s rate: the figure is approximate, like the total', () => {
    expect(savingsView({ ...row(9000, 15000), converted: true })).toMatchObject({ kind: 'progress', approx: true })
    // An older server without the flag: not marked.
    expect(savingsView(row(9000, 15000))).toMatchObject({ approx: false })
  })

  it('a met goal is full and leaves nothing', () => {
    expect(savingsView(row(16000, 15000))).toMatchObject({ pct: 100, met: true, left: 0 })
  })

  it('spending more than came in shows an empty bar and the whole goal left', () => {
    expect(savingsView(row(-2000, 15000))).toMatchObject({ pct: 0, met: false, left: 15000 })
  })
})

describe('goalPresets', () => {
  it('offers quick goals in the person\'s currency', () => {
    expect(goalPresets('DOP')).toEqual([10000, 15000, 25000])
    expect(goalPresets('USD')).toEqual([150, 250, 500])
  })
})
