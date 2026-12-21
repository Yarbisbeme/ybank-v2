/**
 * Query keys for metrics computed in Postgres (account_month_metrics, spending_by_day).
 * Any write that moves money must invalidate `metricsKeys.all`.
 */
export const metricsKeys = {
  all: ['metrics'] as const,
  account: (accountId: string, month: string) => ['metrics', 'account', accountId, month] as const,
  spending: (from: string, to: string) => ['metrics', 'spending', from, to] as const,
  /** credit_card_summary of one card; the rate is part of the key because "available" uses it. */
  card: (cardId: string, usdRate: number | null) => ['metrics', 'card', cardId, usdRate] as const,
  /** credit_card_cycle of one card on a given day (the due countdown changes daily). */
  cardCycle: (cardId: string, day: string) => ['metrics', 'card-cycle', cardId, day] as const,
  /** credit_health in one currency on a given day (days_to_cutoff changes daily). */
  creditHealth: (currency: string, day: string) => ['metrics', 'credit-health', currency, day] as const,
  /** month_savings for the month that starts on monthStart, in the person's currency. */
  savings: (currency: string, monthStart: string) => ['metrics', 'savings', currency, monthStart] as const,
  savingsAll: ['metrics', 'savings'] as const,
  /** Date of a cash account's latest expense, shown at the foot of its card. */
  lastSpend: (accountId: string) => ['metrics', 'last-spend', accountId] as const,
  /** DGII rate that applies to a transfer between two accounts (NULL when exempt). */
  transferTax: (sourceId: string, destinationId: string, day: string) =>
    ['metrics', 'transfer-tax', sourceId, destinationId, day] as const,
}
