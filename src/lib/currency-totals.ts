/**
 * Totals across DOP and USD for display (Inicio's "Tienes en total"). Balances are computed by
 * Postgres; this only decides how to show them in the person's main currency. A conversion needs
 * a real rate (DOP per USD): without one, currencies are shown apart, never added 1:1
 * (owner's decision, 2026-11-30).
 */

export interface CurrencyAmount {
  currency: string
  amount: number
}

export type CombinedTotal =
  /** Everything is in one currency: no rate involved. */
  | { kind: 'single'; currency: string; total: number }
  /** Converted with the app's rate: approximate ("≈"), naming what was converted. */
  | { kind: 'combined'; currency: string; total: number; included: CurrencyAmount[] }
  /** No rate to convert: each currency apart, the main one first. */
  | { kind: 'separate'; totals: CurrencyAmount[] }

const round2 = (n: number) => Math.round(n * 100) / 100

function convert(amount: number, from: string, to: string, rate: number): number {
  if (from === to) return amount
  return to === 'DOP' ? amount * rate : amount / rate
}

export function combineTotals(entries: CurrencyAmount[], main: string, rate: number | null): CombinedTotal {
  const byCurrency = new Map<string, number>()
  for (const e of entries) byCurrency.set(e.currency, (byCurrency.get(e.currency) ?? 0) + (Number(e.amount) || 0))

  const others = [...byCurrency.entries()]
    .filter(([currency, amount]) => currency !== main && amount !== 0)
    .map(([currency, amount]) => ({ currency, amount: round2(amount) }))
  const mainTotal = round2(byCurrency.get(main) ?? 0)

  if (others.length === 0) return { kind: 'single', currency: main, total: mainTotal }

  if (rate && rate > 0) {
    const total = others.reduce((sum, o) => sum + convert(o.amount, o.currency, main, rate), mainTotal)
    return { kind: 'combined', currency: main, total: round2(total), included: others }
  }

  // Nothing in the main currency: the other one is simply what there is.
  if (!byCurrency.has(main) && others.length === 1) {
    return { kind: 'single', currency: others[0].currency, total: others[0].amount }
  }
  return { kind: 'separate', totals: [{ currency: main, amount: mainTotal }, ...others] }
}

interface AccountLike {
  type: string
  currency?: string | null
  current_balance?: number | string | null
}

/**
 * What "Tienes en total" adds: non-card balances and, with debts on, only what is owed on cards
 * (money in favour on a card is not subtracted, nor counted as available).
 */
export function netWorthEntries(accounts: AccountLike[], includeDebts: boolean): CurrencyAmount[] {
  const entries: CurrencyAmount[] = []
  for (const a of accounts) {
    const balance = Number(a.current_balance) || 0
    const currency = a.currency ?? 'DOP'
    if (a.type !== 'credit_card') entries.push({ currency, amount: balance })
    else if (includeDebts && balance < 0) entries.push({ currency, amount: balance })
  }
  return entries
}
