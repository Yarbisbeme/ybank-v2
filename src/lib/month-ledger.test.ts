import { describe, expect, it } from 'vitest'
import { monthLedgerPace, monthLedgerView, type MonthLedgerRow } from './month-ledger'

// Cuentas, component 2 ("libreta del mes"): how much the balance went up or down this month,
// with income, spending and transfers between your own accounts apart. The figures come from
// account_month_metrics (Postgres): inflow = income + incoming transfers/payments, outflow =
// spending + outgoing transfers/payments, adjustments excluded.

const row = (over: Partial<MonthLedgerRow> = {}): MonthLedgerRow => ({
  month_income: 0,
  month_spend: 0,
  month_inflow: 0,
  month_outflow: 0,
  prev_month_spend: 0,
  ...over,
})

describe('monthLedgerView', () => {
  it('savings that received a transfer: the balance went up, and the transfer is not income', () => {
    expect(monthLedgerView(row({ month_spend: 2700, month_inflow: 15000, month_outflow: 2700 }))).toEqual({
      kind: 'month',
      net: 12300,
      direction: 'up',
      income: 0,
      spend: 2700,
      transfers: 15000,
      spendDeltaPct: null,
    })
  })

  it('checking that paid out more than it earned: the balance went down', () => {
    const view = monthLedgerView(
      row({ month_income: 65000, month_spend: 38450, month_inflow: 65000, month_outflow: 78450, prev_month_spend: 43700 }),
    )
    expect(view).toEqual({
      kind: 'month',
      net: -13450,
      direction: 'down',
      income: 65000,
      spend: 38450,
      transfers: -40000,
      spendDeltaPct: 12,
    })
  })

  it('no transfers at all: there is no transfers row (null), not a 0', () => {
    const view = monthLedgerView(row({ month_income: 12.4, month_inflow: 12.4 }))
    expect(view.kind === 'month' && view.transfers).toBeNull()
  })

  it('transfers in and out that cancel out still show, as 0', () => {
    const view = monthLedgerView(row({ month_inflow: 500, month_outflow: 500 }))
    expect(view).toMatchObject({ kind: 'month', net: 0, direction: 'flat', transfers: 0 })
  })

  it('nothing came in or went out this month: empty, never DOP 0.00 as a result', () => {
    expect(monthLedgerView(row({ prev_month_spend: 900 }))).toEqual({ kind: 'empty' })
    expect(monthLedgerView(null)).toEqual({ kind: 'empty' })
  })

  it('the comparison only praises spending less than last month', () => {
    const more = monthLedgerView(row({ month_spend: 500, month_outflow: 500, prev_month_spend: 400 }))
    const same = monthLedgerView(row({ month_spend: 400, month_outflow: 400, prev_month_spend: 400 }))
    const none = monthLedgerView(row({ month_spend: 400, month_outflow: 400, prev_month_spend: 0 }))
    for (const view of [more, same, none]) expect(view.kind === 'month' && view.spendDeltaPct).toBeNull()
  })

  it('works in cents, so floating point never shows a stray 0.01', () => {
    const view = monthLedgerView(row({ month_income: 0.1, month_inflow: 0.3, month_spend: 0.2, month_outflow: 0.2 }))
    expect(view).toMatchObject({ net: 0.1, transfers: 0.2 })
  })
})

describe('monthLedgerPace', () => {
  it('fill is this month, mark is last month at this date, both against the whole of last month', () => {
    expect(monthLedgerPace(row({ month_spend: 400, prev_month_spend: 1000, prev_same_day_spend: 650 }))).toEqual({
      fillPct: 40,
      markPct: 65,
      overPct: 0,
      over: 0,
      passedWholeMonth: false,
      previousAtDate: 650,
      previousFull: 1000,
    })
  })

  it('past the whole of last month: the bar becomes this month and its amber end is what went past', () => {
    const pace = monthLedgerPace(row({ month_spend: 1200, prev_month_spend: 1000, prev_same_day_spend: 900 }))
    expect(pace).toMatchObject({ fillPct: 100, overPct: 16.7, over: 200, markPct: 75, passedWholeMonth: true })
  })

  it('no bar without last month, and none before the database gives "this date last month"', () => {
    expect(monthLedgerPace(row({ month_spend: 400, prev_month_spend: 0, prev_same_day_spend: 0 }))).toBeNull()
    expect(monthLedgerPace(row({ month_spend: 400, prev_month_spend: 1000 }))).toBeNull()
    expect(monthLedgerPace(row({ month_spend: 400, prev_month_spend: 1000, prev_same_day_spend: null }))).toBeNull()
    expect(monthLedgerPace(null)).toBeNull()
  })

  it('no bar when last month had spent nothing by this date: a mark at zero compares nothing', () => {
    expect(monthLedgerPace(row({ month_spend: 400, prev_month_spend: 1000, prev_same_day_spend: 0 }))).toBeNull()
  })
})
