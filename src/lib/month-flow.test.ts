import { describe, expect, it } from 'vitest'
import { barTravel, monthCompareShape, monthFlowShape, monthViews } from './month-flow'

describe('monthFlowShape', () => {
  it('cuts what went out from the right end of what came in', () => {
    expect(monthFlowShape(120000, 30000)).toEqual({ keptPct: 75, outPct: 25, overPct: 0, overspent: false })
    expect(monthFlowShape(90000, 12345.67)).toEqual({ keptPct: 86.3, outPct: 13.7, overPct: 0, overspent: false })
  })

  it('keeps the whole bar green when nothing went out', () => {
    expect(monthFlowShape(5000, 0)).toEqual({ keptPct: 100, outPct: 0, overPct: 0, overspent: false })
  })

  it('still shows a sliver for a tiny spend', () => {
    expect(monthFlowShape(1_000_000, 1)?.outPct).toBeGreaterThan(0)
  })

  it('turns the part past what came in amber when more went out', () => {
    expect(monthFlowShape(18000, 24350)).toEqual({ keptPct: 0, outPct: 73.9, overPct: 26.1, overspent: true })
  })

  it('draws the bar in ink alone, never amber, before anything comes in', () => {
    expect(monthFlowShape(0, 3250)).toEqual({ keptPct: 0, outPct: 100, overPct: 0, overspent: false })
  })

  it('has no bar when nothing came in or went out', () => {
    expect(monthFlowShape(0, 0)).toBeNull()
  })

  it('treats equal in and out as all spent, not overspent', () => {
    expect(monthFlowShape(1000, 1000)).toEqual({ keptPct: 0, outPct: 100, overPct: 0, overspent: false })
  })
})

describe('monthCompareShape', () => {
  it('scales both months to the longer one', () => {
    expect(monthCompareShape(30000, 15000)).toEqual({ currentPct: 100, previousPct: 50 })
    expect(monthCompareShape(7000, 14000)).toEqual({ currentPct: 50, previousPct: 100 })
  })

  it('has nothing to compare when last month had no spending', () => {
    expect(monthCompareShape(500, 0)).toBeNull()
    expect(monthCompareShape(500, null)).toBeNull()
  })

  it('shows an empty bar for this month when nothing went out yet', () => {
    expect(monthCompareShape(0, 15000)).toEqual({ currentPct: 0, previousPct: 100 })
  })
})

describe('monthViews', () => {
  it('lists the views the data allows, the flow first', () => {
    expect(monthViews(true, true)).toEqual(['flow', 'compare'])
    expect(monthViews(true, false)).toEqual(['flow'])
    expect(monthViews(false, true)).toEqual(['compare'])
    expect(monthViews(false, false)).toEqual([])
  })
})

describe('barTravel', () => {
  it('starts the bar where its twin was and at its width', () => {
    // "Salió" at the right end of the flow bar; December's bar lower left and wider.
    expect(barTravel({ left: 300, top: 120, width: 70 }, { left: 66, top: 100, width: 210 })).toEqual({
      x: 234,
      y: 20,
      scaleX: 0.333,
    })
  })

  it('moves nothing when one of the two bars has no width', () => {
    expect(barTravel({ left: 0, top: 0, width: 0 }, { left: 10, top: 10, width: 100 })).toBeNull()
    expect(barTravel({ left: 0, top: 0, width: 50 }, { left: 10, top: 10, width: 0 })).toBeNull()
  })
})
