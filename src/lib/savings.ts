/**
 * The month's savings against the person's goal (plan step 7, Inicio). Postgres measures it
 * (month_savings: income minus spending of the month, in the person's currency); this only decides
 * what the line on Inicio says.
 */
export interface MonthSavingsRow {
  month: string
  currency: string
  income: number | string | null
  spent: number | string | null
  saved: number | string | null
  goal: number | string | null
  /** The other currency was converted at today's market rate: the figure is approximate. */
  converted?: boolean | null
}

export type SavingsView =
  | { kind: 'no_goal' }
  /** Two currencies and no rate today: they are not added 1:1, so there is no figure. */
  | { kind: 'no_rate'; goal: number }
  | { kind: 'progress'; saved: number; goal: number; pct: number; met: boolean; left: number; approx: boolean }

const num = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function savingsView(row: MonthSavingsRow | null | undefined): SavingsView {
  const goal = num(row?.goal) ?? 0
  if (goal <= 0) return { kind: 'no_goal' }
  const saved = num(row?.saved)
  if (saved === null) return { kind: 'no_rate', goal }
  const pct = Math.max(0, Math.min(100, Math.round((saved / goal) * 100)))
  const met = saved >= goal
  return { kind: 'progress', saved, goal, pct, met, left: met ? 0 : goal - Math.max(saved, 0), approx: row?.converted === true }
}

/** Quick goals in the person's currency (the ones Ajustes used to offer). */
export function goalPresets(currency: string): number[] {
  return currency === 'USD' ? [150, 250, 500] : [10000, 15000, 25000]
}
