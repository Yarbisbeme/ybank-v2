/**
 * Presentation helpers over the rows of spending_by_day() (already aggregated and complete in
 * Postgres). Only display concerns live here: picking the window and converting currency for
 * the selected display currency.
 */

export type CurrencyCode = 'DOP' | 'USD'

export interface SpendingRow {
  day: string // YYYY-MM-DD
  currency: string
  category_id: string | null
  category_name: string | null
  /** Translation key of a system category (categories.key); null for the user's own. */
  category_key?: string | null
  source: 'expense' | 'external_transfer'
  total: number
}

export interface DisplayCurrency {
  currency: CurrencyCode
  /** DOP per USD; null without a real rate (then the other currency is left out, never 1:1). */
  rate: number | null
}


/** True when an amount in `from` cannot be shown in the display currency (no rate). */
const leftOut = (from: string, { currency, rate }: DisplayCurrency) => from !== currency && !rate

export function toDisplay(amount: number, from: string, { currency, rate }: DisplayCurrency): number {
  const value = Math.abs(Number(amount) || 0)
  if (from === currency) return value
  if (!rate) return 0
  if (currency === 'USD' && from === 'DOP') return value / rate
  if (currency === 'DOP' && from === 'USD') return value * rate
  return value
}

const pad = (n: number) => String(n).padStart(2, '0')
export const toIsoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * First day of the previous month .. today: one window for every dashboard figure.
 * `prevSameDay` is today's day in the previous month (clamped to its last day), so this month
 * so far is compared with last month at the same point, never with the whole month.
 */
export function dashboardWindow(today: Date = new Date()) {
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1)
  const prevMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1)
  const prevMonthLastDay = new Date(today.getFullYear(), today.getMonth(), 0).getDate()
  const prevSameDay = new Date(
    today.getFullYear(),
    today.getMonth() - 1,
    Math.min(today.getDate(), prevMonthLastDay),
  )
  return {
    from: toIsoDate(prevMonthStart),
    to: toIsoDate(today),
    monthStart: toIsoDate(monthStart),
    prevMonthStart: toIsoDate(prevMonthStart),
    prevSameDay: toIsoDate(prevSameDay),
  }
}

/**
 * Expenses this month so far vs. last month up to the same day, in the display currency.
 * `savingsDeltaPct` is how much less was spent, or null when not less. `previousFull` is the
 * whole of last month (the length of the pace bar on tablet and desktop).
 */
export function monthSpendTotals(
  rows: SpendingRow[],
  window: { monthStart: string; prevMonthStart: string; prevSameDay: string },
  display: DisplayCurrency,
) {
  let current = 0
  let previous = 0
  let previousFull = 0
  let hasConverted = false
  const excluded = new Set<string>()
  for (const r of rows) {
    if (r.source !== 'expense') continue
    if (leftOut(r.currency, display)) {
      if (r.day >= window.monthStart) excluded.add(r.currency)
      continue
    }
    const amount = toDisplay(r.total, r.currency, display)
    if (r.day >= window.monthStart) {
      current += amount
      if (r.currency !== display.currency && amount > 0) hasConverted = true
    } else if (r.day >= window.prevMonthStart) {
      previousFull += amount
      if (r.day <= window.prevSameDay) previous += amount
    }
  }
  const savingsDeltaPct =
    previous > 0 && current < previous ? Math.round(((previous - current) / previous) * 100) : null
  return { current, previous, previousFull, savingsDeltaPct, excluded: [...excluded], hasConverted }
}

/**
 * Top categories of this month's expenses, largest first. `name` is null for expenses without a
 * category: the client words that in its language.
 */
export function categoryBreakdown(
  rows: SpendingRow[],
  monthStart: string,
  display: DisplayCurrency,
  limit = 5,
): { name: string | null; total: number }[] {
  const byName = new Map<string | null, number>()
  for (const r of rows) {
    if (r.source !== 'expense' || r.day < monthStart || leftOut(r.currency, display)) continue
    const name = r.category_name || null
    byName.set(name, (byName.get(name) ?? 0) + toDisplay(r.total, r.currency, display))
  }
  return Array.from(byName, ([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit)
}

export interface CategoryDistributionItem {
  /** null: no category, or the "Otros" part (see isOther); the client words both. */
  name: string | null
  total: number
  sharePct: number
  isLead: boolean
  /** Everything past the top N, as one part, so the bar adds up to the whole month. */
  isOther: boolean
}

export interface CategoryDistributionResult {
  items: CategoryDistributionItem[]
  excluded: string[]
  hasConverted: boolean
}

/**
 * Top categories of this month's expenses with integer shares summing to 100,
 * plus whether any category amount required currency conversion or was left out without a rate.
 */
export function categoryDistribution(
  rows: SpendingRow[],
  monthStart: string,
  display: DisplayCurrency,
  limit = 3,
): CategoryDistributionResult {
  const byName = new Map<string | null, number>()
  const excluded = new Set<string>()
  let hasConverted = false

  for (const r of rows) {
    if (r.source !== 'expense' || r.day < monthStart) continue
    if (leftOut(r.currency, display)) {
      excluded.add(r.currency)
      continue
    }
    const converted = toDisplay(r.total, r.currency, display)
    if (r.currency !== display.currency && converted > 0) hasConverted = true
    const name = r.category_name || null
    byName.set(name, (byName.get(name) ?? 0) + converted)
  }

  const ranked = Array.from(byName, ([name, total]) => ({ name, total, isOther: false }))
    .filter((entry) => entry.total > 0)
    .sort((a, b) => b.total - a.total)
  const top = ranked.slice(0, limit)
  const rest = ranked.slice(limit).reduce((acc, entry) => acc + entry.total, 0)
  if (rest > 0) top.push({ name: null, total: rest, isOther: true })

  const sum = top.reduce((acc, entry) => acc + entry.total, 0)
  if (top.length === 0 || sum <= 0) {
    return { items: [], excluded: [...excluded], hasConverted }
  }

  const rawShares = top.map((entry) => (entry.total / sum) * 100)
  const floors = rawShares.map((s) => Math.floor(s))
  const remainder = 100 - floors.reduce((acc, v) => acc + v, 0)
  const order = rawShares
    .map((s, idx) => ({ idx, frac: s - floors[idx] }))
    .sort((a, b) => b.frac - a.frac)

  for (let i = 0; i < remainder && i < order.length; i++) {
    floors[order[i].idx] += 1
  }

  return {
    items: top.map((entry, idx) => ({
      name: entry.name,
      total: entry.total,
      sharePct: floors[idx],
      isLead: idx === 0,
      isOther: entry.isOther,
    })),
    excluded: [...excluded],
    hasConverted,
  }
}
const oneDecimal = (n: number) => Math.round(n * 10) / 10

/**
 * The pace bar of "Cómo va <mes>": its length is the whole of last month, `fillPct` is this month
 * so far and `markPct` where last month was on the same day. Null without spending last month:
 * there is nothing to compare with, so no bar.
 */
export function paceBar(totals: { current: number; previous: number; previousFull: number }) {
  const { current, previous, previousFull } = totals
  if (!(previousFull > 0)) return null
  return paceShape(current, previous, previousFull)
}

/**
 * The bar is the whole of last month; the fill, this month so far; the mark, last month at the
 * same day. Once this month passes the whole of last month the bar becomes this month instead:
 * last month is the dark part, what went past it the amber end (`overPct`), and `over` is that
 * amount. All in the same units as the figures given.
 */
export function paceShape(current: number, previous: number, previousFull: number) {
  const pct = (value: number, whole: number) => oneDecimal(Math.min(100, Math.max(0, (value / whole) * 100)))
  const passedWholeMonth = current > previousFull
  const whole = passedWholeMonth ? current : previousFull
  return {
    fillPct: pct(current, whole),
    markPct: pct(previous, whole),
    overPct: passedWholeMonth ? oneDecimal(100 - pct(previousFull, whole)) : 0,
    over: passedWholeMonth ? current - previousFull : 0,
    passedWholeMonth,
  }
}



/**
 * What went out on each day, from the complete per-day figures (the list only holds one page, so
 * a day split across two pages would add up short). A day is left out when part of it cannot be
 * shown in the display currency (no rate): a partial figure would read as the whole day.
 */
export function dayOutTotals(rows: SpendingRow[], display: DisplayCurrency) {
  const days = new Map<string, { total: number; converted: boolean; partial: boolean }>()
  for (const r of rows) {
    if (r.source !== 'expense') continue
    const day = days.get(r.day) ?? { total: 0, converted: false, partial: false }
    if (leftOut(r.currency, display)) day.partial = true
    else {
      const amount = toDisplay(r.total, r.currency, display)
      day.total += amount
      if (r.currency !== display.currency && amount > 0) day.converted = true
    }
    days.set(r.day, day)
  }
  const out = new Map<string, { total: number; converted: boolean }>()
  for (const [day, value] of days) {
    if (!value.partial && value.total > 0) out.set(day, { total: value.total, converted: value.converted })
  }
  return out
}
