/**
 * Creating and editing a card with a dollar balance in one form (doc 09 §3.1, T4d). Postgres
 * decides and writes everything in one call (save_account); these helpers only say what to show.
 */

interface CardLike {
  id: string
  type: string
  currency: string
  is_active?: boolean | null
  linked_card_id?: string | null
}

/** Separate cards in the other currency that can become this card's dollar side. */
export function linkableDollarCards<T extends CardLike>(cardId: string | null, currency: string, accounts: T[]): T[] {
  const primaries = new Set(accounts.map((a) => a.linked_card_id).filter(Boolean))
  return accounts.filter(
    (a) =>
      a.id !== cardId &&
      a.type === 'credit_card' &&
      a.is_active !== false &&
      a.currency !== currency &&
      !a.linked_card_id &&
      !primaries.has(a.id),
  )
}

/** The peso debt the DB will derive, for an "≈" hint while typing. */
export function estimatedPrimaryDebt(input: {
  limit: number | null
  available: number
  debtSecondary: number
  rate: number | null
}): number | null {
  if (!input.limit || input.limit <= 0) return null
  if (input.debtSecondary > 0 && !input.rate) return null
  const debt = input.limit - input.available - input.debtSecondary * (input.rate ?? 0)
  return Math.max(0, Math.round(debt * 100) / 100)
}
