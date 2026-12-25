// The month on Inicio and Cuentas (owner picked option A of the mockup on 2026-12-25): one bar
// that is what came in, with what went out cut from its right end, and a second view that puts
// this month's spending next to the whole of last month. Only the shapes are worked out here;
// the figures come from Postgres.

const cents = (value: number | null | undefined) => Math.round(Math.abs(Number(value ?? 0)) * 100)
const oneDecimal = (n: number) => Math.round(n * 10) / 10
const share = (part: number, whole: number) => oneDecimal(Math.min(100, Math.max(0, (part / whole) * 100)))

export type MonthFlowShape = {
  /** Green, from the left: what came in and has not gone out. */
  keptPct: number
  /** Ink, at the right end: what went out, as far as what came in covers it. */
  outPct: number
  /** Amber, from the left: what went out past everything that came in. */
  overPct: number
  /** True when more went out than came in. */
  overspent: boolean
}

/**
 * The bar is what came in. With nothing in yet the bar is all ink and never amber: early in the
 * month the salary has not arrived, and a whole amber bar every month would only be noise.
 * Null when nothing came in and nothing went out.
 */
export function monthFlowShape(income: number, spend: number): MonthFlowShape | null {
  const inc = cents(income)
  const out = cents(spend)
  if (inc === 0 && out === 0) return null
  if (inc === 0) return { keptPct: 0, outPct: 100, overPct: 0, overspent: false }
  if (out <= inc) {
    const outPct = out === 0 ? 0 : Math.max(share(out, inc), 0.1)
    return { keptPct: oneDecimal(100 - outPct), outPct, overPct: 0, overspent: false }
  }
  const outPct = share(inc, out)
  return { keptPct: 0, outPct, overPct: oneDecimal(100 - outPct), overspent: true }
}

export type MonthCompareShape = {
  /** This month so far, against the longer of the two. */
  currentPct: number
  /** The whole of last month, against the longer of the two. */
  previousPct: number
}

/** Null when last month had no spending: there is nothing to put next to this month. */
export function monthCompareShape(current: number, previousFull: number | null | undefined): MonthCompareShape | null {
  const prev = cents(previousFull)
  if (prev === 0) return null
  const cur = cents(current)
  const whole = Math.max(cur, prev)
  return { currentPct: share(cur, whole), previousPct: share(prev, whole) }
}

export type MonthView = 'flow' | 'compare'

/** Which views the block has: the flow needs what came in; the comparison needs last month. */
export function monthViews(hasIncome: boolean, hasCompare: boolean): MonthView[] {
  const views: MonthView[] = []
  if (hasIncome) views.push('flow')
  if (hasCompare) views.push('compare')
  return views
}

export type Box = { left: number; top: number; width: number }

/**
 * The bar that moves between the two views (owner picked "la barra crece" on 2026-12-25): what
 * went out in the first view becomes this month's bar in the second, and back. The bar is drawn
 * where it ends up and starts from where its twin was, so it travels and grows from there.
 * Returns the transform that puts `to` over `from` (origin at its left edge), or null when there
 * is nothing to move from.
 */
export function barTravel(from: Box, to: Box): { x: number; y: number; scaleX: number } | null {
  if (!(from.width > 0) || !(to.width > 0)) return null
  return {
    x: Math.round((from.left - to.left) * 10) / 10,
    y: Math.round((from.top - to.top) * 10) / 10,
    scaleX: Math.round((from.width / to.width) * 1000) / 1000,
  }
}
