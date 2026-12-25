// Cuentas, component 2 ("libreta del mes"): what happened to a savings/checking/cash balance
// this month. Income and spending are told apart from transfers between your own accounts,
// so a transfer into savings never reads as income. Figures come from account_month_metrics.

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
