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
  id?: string
  type: string
  currency?: string | null
  current_balance?: number | string | null
  include_in_net_worth?: boolean | null
  linked_card_id?: string | null
}

/**
 * Splits accounts into those counted in the net worth total and those marked as outside it.
 * The secondary side of a dual-currency card follows its primary card.
 */
export function partitionNetWorthAccounts<T extends AccountLike>(
  accounts: T[],
): { included: T[]; excluded: T[] } {
  const excludedPrimaryIds = new Set(
    accounts
      .filter((a) => a.id && a.include_in_net_worth === false)
      .map((a) => a.id as string),
  )

  const included: T[] = []
  const excluded: T[] = []

  for (const a of accounts) {
    const isExcluded =
      a.include_in_net_worth === false ||
      (Boolean(a.linked_card_id) && excludedPrimaryIds.has(a.linked_card_id as string))
    if (isExcluded) excluded.push(a)
    else included.push(a)
  }

  return { included, excluded }
}

/**
 * What "Tienes en total" adds: non-card balances and, with debts on, only what is owed on cards
 * (money in favour on a card is not subtracted, nor counted as available).
 */
export function netWorthEntries(accounts: AccountLike[], includeDebts: boolean): CurrencyAmount[] {
  const entries: CurrencyAmount[] = []
  const { included } = partitionNetWorthAccounts(accounts)
  for (const a of included) {
    const balance = Number(a.current_balance) || 0
    const currency = a.currency ?? 'DOP'
    if (a.type !== 'credit_card') entries.push({ currency, amount: balance })
    else if (includeDebts && balance < 0) entries.push({ currency, amount: balance })
  }
  return entries
}

/**
 * How much of what you have you owe (Inicio's debt ring): the owed amount and its share of the
 * total without debts, 0 to 1. Only when both readings are one figure in one currency; without a
 * rate there is no share to draw.
 */
export function debtPart(
  assets: CombinedTotal,
  net: CombinedTotal,
): { share: number; owed: number; currency: string | null } {
  if (assets.kind === 'separate' || net.kind === 'separate' || assets.currency !== net.currency) {
    return { share: 0, owed: 0, currency: null }
  }
  const owed = Math.max(0, round2(assets.total - net.total))
  const share = owed <= 0 ? 0 : assets.total <= 0 ? 1 : Math.min(1, owed / assets.total)
  return { share, owed, currency: assets.currency }
}

/**
 * Balances of the counted accounts of some types: Inicio shows how much sits in savings and how
 * much in checking and cash under the total, not how many accounts there are.
 */
export function typeEntries(accounts: AccountLike[], types: readonly string[]): CurrencyAmount[] {
  const { included } = partitionNetWorthAccounts(accounts)
  return included
    .filter((a) => types.includes(a.type))
    .map((a) => ({ currency: a.currency ?? 'DOP', amount: Number(a.current_balance) || 0 }))
}

/**
 * True while a total that needs a rate has none yet and the ask has not failed: the screen shows a
 * placeholder instead of "Falta tasa", which is only for a rate that really could not be had.
 */
export function waitingForRate(needsRate: boolean, hasRate: boolean, rateUnavailable: boolean): boolean {
  return needsRate && !hasRate && !rateUnavailable
}

/**
 * Ajustes → Moneda: the same total Inicio shows without debts (accounts left out of the total stay
 * out, the USD side of a dual card follows its card), plus how much of it is in each currency.
 */
export function settingsCurrencySummary(
  accounts: AccountLike[],
  main: string,
  rate: number | null,
): { total: CombinedTotal; dopTotal: number; usdTotal: number } {
  const entries = netWorthEntries(accounts, false)
  const sum = (currency: string) =>
    round2(entries.filter((e) => e.currency === currency).reduce((s, e) => s + e.amount, 0))
  return { total: combineTotals(entries, main, rate), dopTotal: sum('DOP'), usdTotal: sum('USD') }
}
