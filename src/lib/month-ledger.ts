// Cuentas, component 2 ("libreta del mes"): what happened to a savings/checking/cash balance
// this month. Income and spending are told apart from transfers between your own accounts,
// so a transfer into savings never reads as income. Figures come from account_month_metrics.

import { paceShape } from './spending'

export type MonthLedgerRow = {
  month_income: number
  month_spend: number
  month_inflow: number
  month_outflow: number
  prev_month_spend: number
  /** Last month up to today's day; null or absent when the database doesn't give it yet. */
  prev_same_day_spend?: number | null
}

export type MonthLedgerView =
  | { kind: 'empty' }
  | {
      kind: 'month'
      /** inflow − outflow: how much the balance moved this month. */
      net: number
      direction: 'up' | 'down' | 'flat'
      income: number
      spend: number
      /** Net transfers/payments with your other accounts; null when there were none. */
      transfers: number | null
      /** Whole percent spent less than last month; null unless it is a real drop. */
      spendDeltaPct: number | null
    }

const cents = (value: number | null | undefined) => Math.round(Number(value ?? 0) * 100)

/**
 * The month's bar on the phone (owner approved the Cuentas mockup on 2026-12-19), as on Inicio:
 * the bar is the whole of last month, the fill this month's spending so far, the mark last month
 * at this date. Null when there is nothing to measure against: no spending last month, or no
 * "this date last month" figure from the database yet.
 */
export function monthLedgerPace(row: MonthLedgerRow | null | undefined) {
  if (!row || row.prev_same_day_spend == null) return null
  const full = cents(row.prev_month_spend)
  if (full <= 0) return null
  const spend = cents(row.month_spend)
  const atDate = cents(row.prev_same_day_spend)
  // Nothing spent by this date last month leaves the mark at 0 and the sentence reads
  // "Last month by this date: DOP 0.00", a comparison that says nothing. No bar then.
  if (atDate <= 0) return null
  const shape = paceShape(spend, atDate, full)
  return {
    ...shape,
    over: shape.over / 100,
    previousAtDate: atDate / 100,
    previousFull: full / 100,
  }
}

export function monthLedgerView(row: MonthLedgerRow | null | undefined): MonthLedgerView {
  if (!row) return { kind: 'empty' }
  const income = cents(row.month_income)
  const spend = cents(row.month_spend)
  const inflow = cents(row.month_inflow)
  const outflow = cents(row.month_outflow)
  if (inflow === 0 && outflow === 0) return { kind: 'empty' }

  const transfersIn = inflow - income
  const transfersOut = outflow - spend
  const net = inflow - outflow
  const prev = cents(row.prev_month_spend)
  const pct = prev > 0 && spend < prev ? Math.round(((prev - spend) / prev) * 100) : 0

  return {
    kind: 'month',
    net: net / 100,
    direction: net > 0 ? 'up' : net < 0 ? 'down' : 'flat',
    income: income / 100,
    spend: spend / 100,
    transfers: transfersIn === 0 && transfersOut === 0 ? null : (transfersIn - transfersOut) / 100,
    spendDeltaPct: pct >= 1 ? pct : null,
  }
}
