import { cardDebt } from './credit-card'

/**
 * "Crédito" on Inicio for tablet and desktop: one row per card with what is owed per currency and
 * when it cuts. Every amount and date comes from Postgres (credit_card_summary, credit_card_cycle);
 * this only decides what to show and in which order.
 */

/** A visible credit card (the dollar side of a dual card travels inside it as `secondary`). */
export interface CreditRailCard {
  id: string
  name: string
  color: string | null
  currency: string
  cutoffDay: number | null
  /** Signed balance of the primary side (debt < 0). */
  balance: number
  secondary: { currency: string; balance: number } | null
}

export type CreditRailCutoff =
  | { kind: 'days'; days: number }
  | { kind: 'today' }
  /** The card has no cutoff day: never a made-up countdown. */
  | { kind: 'none' }
  /** Its cycle has not loaded yet. */
  | { kind: 'unknown' }

export interface CreditRailRow {
  id: string
  name: string
  color: string | null
  /** Only the currencies with something owed; empty when nothing is owed. */
  debts: { currency: string; amount: number }[]
  cutoff: CreditRailCutoff
}

type SummaryDebts = { debt_primary: number; debt_secondary: number }
type CycleDates = { next_cutoff: string | null; last_cutoff: string | null } | null

const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

function cutoffOf(card: CreditRailCard, cycle: CycleDates | undefined, today: string): CreditRailCutoff {
  if (card.cutoffDay === null) return { kind: 'none' }
  if (cycle === undefined) return { kind: 'unknown' }
  // credit_card_cycle counts the cutoff day itself as the last cutoff.
  if (cycle?.last_cutoff === today) return { kind: 'today' }
  if (!cycle?.next_cutoff) return { kind: 'none' }
  return { kind: 'days', days: Math.round(dayNumber(cycle.next_cutoff) - dayNumber(today)) }
}

const SORT_RANK: Record<CreditRailCutoff['kind'], number> = { today: 0, days: 0, unknown: 1, none: 2 }
const daysOf = (c: CreditRailCutoff) => (c.kind === 'days' ? c.days : 0)

export function creditRailRows(
  cards: CreditRailCard[],
  summaries: Map<string, SummaryDebts>,
  cycles: Map<string, CycleDates>,
  today: string,
): CreditRailRow[] {
  const rows = cards.map((card): CreditRailRow => {
    const summary = summaries.get(card.id)
    const primary = summary ? Number(summary.debt_primary) || 0 : cardDebt(card.balance)
    const secondary = card.secondary
      ? summary
        ? Number(summary.debt_secondary) || 0
        : cardDebt(card.secondary.balance)
      : 0
    const debts = [
      { currency: card.currency, amount: primary },
      ...(card.secondary ? [{ currency: card.secondary.currency, amount: secondary }] : []),
    ].filter((d) => d.amount > 0)
    return {
      id: card.id,
      name: card.name,
      color: card.color,
      debts,
      cutoff: cutoffOf(card, cycles.has(card.id) ? (cycles.get(card.id) ?? null) : undefined, today),
    }
  })
  return rows.sort(
    (a, b) =>
      SORT_RANK[a.cutoff.kind] - SORT_RANK[b.cutoff.kind] ||
      daysOf(a.cutoff) - daysOf(b.cutoff) ||
      a.name.localeCompare(b.name),
  )
}
