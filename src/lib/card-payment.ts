/**
 * "Próximo pago" of a credit card (doc 09 §5, T4b): when the payment is due and how much is
 * left of the statement, per currency. The figures come from credit_card_cycle and
 * credit_card_summary (Postgres); these helpers only decide what to show and offer.
 */
import type { CardSummaryRow } from './credit-card'

/** One row of public.credit_card_cycle(). Cycle fields are NULL without cutoff/due days. */
export interface CardCycleRow {
  primary_id: string
  secondary_id: string | null
  last_cutoff: string | null
  next_cutoff: string | null
  due_date: string | null
  days_to_due: number | null
  statement_balance_primary: number | null
  statement_balance_secondary: number | null
  paid_primary: number | null
  paid_secondary: number | null
  pending_primary: number | null
  pending_secondary: number | null
  minimum_payment_primary: number | null
  minimum_payment_secondary: number | null
  /** Minimum still to pay; NULL when nobody recorded the minimum. */
  minimum_pending_primary: number | null
  minimum_pending_secondary: number | null
  statement_source: string | null
}

export type CardSide = 'primary' | 'secondary'

/**
 * The "Mínimo" cell: what is left of a recorded minimum, "covered" once it was paid (never
 * "DOP 0.00", which reads as "nothing was asked"), or "note" when nobody recorded it.
 */
export type MinimumCell = { kind: 'amount'; amount: number } | { kind: 'covered' } | { kind: 'note' }

export interface NextPaymentSide {
  side: CardSide
  currency: string
  /** NULL when the bank's balance at the cutoff is unknown (statement_source = 'unknown'). */
  statement: number | null
  pending: number | null
  minimum: MinimumCell
}

export type NextPaymentView =
  | { kind: 'setup' }
  | { kind: 'settled'; dueDate: string; lastCutoff: string; nextCutoff: string | null }
  | { kind: 'due'; dueDate: string; daysToDue: number; urgent: boolean; sides: NextPaymentSide[] }
  /** Nothing of the last cutoff is known: say what is missing, never "up to date" (doc 09 K1). */
  | { kind: 'unknown'; dueDate: string; daysToDue: number; urgent: boolean; lastCutoff: string }

/** Within this many days (or past due) the block asks for attention. */
export const DUE_URGENT_DAYS = 5

const num = (value: number | string | null | undefined): number => Number(value) || 0
const numOrNull = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined ? null : Number(value)

/**
 * The card was added after its last cutoff and nobody recorded the bank's balance of that cutoff:
 * what it owed that day cannot be computed (doc 09 K1). Postgres sends that side's balance NULL;
 * from the next cutoff on it is computed from the history. What is left never exceeds what the
 * card owes today (#278), so a side that owes nothing comes with pending 0: that side is paid off,
 * not unknown, even if its cutoff balance stays NULL.
 */
export function sideStatementUnknown(cycle: CardCycleRow, side: CardSide): boolean {
  if (!cycle.last_cutoff) return false
  if (side === 'secondary' && !cycle.secondary_id) return false
  const primary = side === 'primary'
  const balance = primary ? cycle.statement_balance_primary : cycle.statement_balance_secondary
  const pending = primary ? cycle.pending_primary : cycle.pending_secondary
  const missing = (value: number | string | null | undefined) => value === null || value === undefined
  return missing(balance) && missing(pending)
}

function minimumCell(recorded: number | string | null, pending: number | string | null): MinimumCell {
  const minimum = numOrNull(recorded)
  const left = numOrNull(pending)
  if (minimum === null || left === null) return { kind: 'note' }
  if (minimum > 0 && left <= 0) return { kind: 'covered' }
  return { kind: 'amount', amount: left }
}

export function nextPaymentView(
  cycle: CardCycleRow | null,
  currencies: { primary: string; secondary: string | null },
): NextPaymentView {
  if (!cycle || !cycle.last_cutoff || !cycle.due_date || cycle.days_to_due === null) {
    return { kind: 'setup' }
  }

  // An unknown side stays NULL: num() would turn it into 0, which reads as "nothing left".
  const figure = (side: CardSide, value: number | string | null) => (sideStatementUnknown(cycle, side) ? null : num(value))
  const sides: NextPaymentSide[] = [
    {
      side: 'primary',
      currency: currencies.primary,
      statement: figure('primary', cycle.statement_balance_primary),
      pending: figure('primary', cycle.pending_primary),
      minimum: minimumCell(cycle.minimum_payment_primary, cycle.minimum_pending_primary),
    },
  ]
  if (cycle.secondary_id && currencies.secondary) {
    sides.push({
      side: 'secondary',
      currency: currencies.secondary,
      statement: figure('secondary', cycle.statement_balance_secondary),
      pending: figure('secondary', cycle.pending_secondary),
      minimum: minimumCell(cycle.minimum_payment_secondary, cycle.minimum_pending_secondary),
    })
  }

  const daysToDue = Number(cycle.days_to_due)
  const urgent = daysToDue <= DUE_URGENT_DAYS
  if (sides.every((s) => s.pending === null)) {
    return { kind: 'unknown', dueDate: cycle.due_date, daysToDue, urgent, lastCutoff: cycle.last_cutoff }
  }
  if (sides.every((s) => s.pending !== null && s.pending <= 0)) {
    return {
      kind: 'settled',
      dueDate: cycle.due_date,
      lastCutoff: cycle.last_cutoff,
      nextCutoff: cycle.next_cutoff,
    }
  }
  return { kind: 'due', dueDate: cycle.due_date, daysToDue, urgent, sides }
}

/** How far the due date is, as a key of accounts.due.* and its days (always positive). */
export type DueStatus = {
  key: 'overdue' | 'yesterday' | 'today' | 'tomorrow' | 'inDays'
  days: number
}

export function dueStatus(daysToDue: number): DueStatus {
  if (daysToDue < -1) return { key: 'overdue', days: -daysToDue }
  if (daysToDue === -1) return { key: 'yesterday', days: 1 }
  if (daysToDue === 0) return { key: 'today', days: 0 }
  if (daysToDue === 1) return { key: 'tomorrow', days: 1 }
  return { key: 'inDays', days: daysToDue }
}

/** Colour of the due line: quiet with time, pending within DUE_URGENT_DAYS, debit once passed. */
export type DueTone = 'muted' | 'pending' | 'debit'

export function dueTone(daysToDue: number): DueTone {
  if (daysToDue < 0) return 'debit'
  if (daysToDue <= DUE_URGENT_DAYS) return 'pending'
  return 'muted'
}

/** Whole calendar days from one YYYY-MM-DD date to another (UTC, so no DST drift). */
export function daysBetween(fromIso: string, toIso: string): number {
  const utc = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((utc(toIso) - utc(fromIso)) / 86_400_000)
}

/** The limit use converts the dollar debt with the app's rate: say "≈" only then. */
export function usageIsApprox(summary: CardSummaryRow | null): boolean {
  return Boolean(summary?.secondary_id) && num(summary?.debt_secondary) > 0
}

/** Money in favour per currency (pesos first). It is never part of what is available. */
export function favorAmounts(
  summary: CardSummaryRow | null,
  currencies: { primary: string; secondary: string | null },
): { currency: string; amount: number }[] {
  if (!summary) return []
  const out: { currency: string; amount: number }[] = []
  if (num(summary.favor_primary) > 0) out.push({ currency: currencies.primary, amount: num(summary.favor_primary) })
  if (summary.secondary_id && currencies.secondary && num(summary.favor_secondary) > 0) {
    out.push({ currency: currencies.secondary, amount: num(summary.favor_secondary) })
  }
  return out
}

/** The side Pagar opens on: the one with something left of the statement, pesos first. */
export function defaultPaySide(cycle: CardCycleRow): CardSide {
  if (num(cycle.pending_primary) > 0) return 'primary'
  if (cycle.secondary_id && num(cycle.pending_secondary) > 0) return 'secondary'
  return 'primary'
}

export type PayOption = 'minimum' | 'statement' | 'total'

/** "Al corte" is what avoids interest: Pagar opens on it (owner's decision, 2026-11-29). */
export const DEFAULT_PAY_OPTION: PayOption = 'statement'

export interface PayOptionView {
  option: PayOption
  /** NULL when unknown or nothing is left: the option cannot be chosen. */
  amount: number | null
  /** «Al corte» on a side whose cutoff balance nobody recorded: the sheet says so. */
  unknown?: true
}

const positiveOrNull = (value: number | null): number | null =>
  value !== null && value > 0 ? value : null

/** Without a known cycle (no cutoff recorded, or not loaded) only «Todo» can have an amount. */
export function payOptions(
  side: CardSide,
  cycle: CardCycleRow | null,
  summary: CardSummaryRow | null,
): PayOptionView[] {
  const primary = side === 'primary'
  const minimum = cycle ? numOrNull(primary ? cycle.minimum_pending_primary : cycle.minimum_pending_secondary) : null
  const statement = cycle ? num(primary ? cycle.pending_primary : cycle.pending_secondary) : 0
  const total = summary ? num(primary ? summary.debt_primary : summary.debt_secondary) : null
  const unknown = cycle !== null && sideStatementUnknown(cycle, side)
  return [
    { option: 'minimum', amount: positiveOrNull(minimum) },
    unknown ? { option: 'statement', amount: null, unknown: true } : { option: 'statement', amount: positiveOrNull(statement) },
    { option: 'total', amount: positiveOrNull(total) },
  ]
}

/** What the amount field holds: one of the options, or an amount the person typed. */
export type PayChoice = PayOption | 'custom'

/**
 * Pagar opens on «Al corte»; without it, on the first option with an amount; else on typing.
 * When the cutoff is unknown nothing is chosen (owner, 2026-12-09): «Todo» would push to pay more
 * than needed, so the person types the amount or notes the cutoff.
 */
export function initialPayChoice(options: PayOptionView[]): PayChoice {
  if (options.some((o) => o.option === 'statement' && o.unknown)) return 'custom'
  return (
    options.find((o) => o.option === DEFAULT_PAY_OPTION && o.amount !== null)?.option ??
    options.find((o) => o.amount !== null)?.option ??
    'custom'
  )
}

/** A typed amount marks the option it equals; any other amount leaves none marked. */
export function payChoiceForAmount(options: PayOptionView[], amountText: string): PayChoice {
  const typed = Number(amountText)
  if (!amountText.trim() || !(typed > 0)) return 'custom'
  return options.find((o) => o.amount !== null && o.amount === typed)?.option ?? 'custom'
}
