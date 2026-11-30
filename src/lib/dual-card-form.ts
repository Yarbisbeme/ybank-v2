/**
 * Creating and editing a card with a dollar balance in one form (doc 09 §3.1, T4d). The money
 * is written by Postgres (create_credit_card, set_card_balances, set_account_balance,
 * link_credit_cards); these helpers only decide which calls a save needs and what to show.
 */

export type AddDollarMode = 'create' | 'link' | null

export type CardSaveStep =
  | 'create_secondary'
  | 'link_secondary'
  | 'set_available'
  | 'set_card_balances'
  | 'set_secondary_balance'

/**
 * Balances are only written when the person edited an amount. Saving only the style of a
 * dual card must not create an adjustment just because today's rate differs.
 */
export function planCardSave(input: {
  isDualPrimary: boolean
  addDollar: AddDollarMode
  availableTouched: boolean
  debtTouched: boolean
}): CardSaveStep[] {
  const steps: CardSaveStep[] = []
  if (input.addDollar === 'create') steps.push('create_secondary')
  if (input.addDollar === 'link') steps.push('link_secondary')
  const isDual = input.isDualPrimary || input.addDollar !== null

  if (!isDual) {
    if (input.availableTouched) steps.push('set_available')
    return steps
  }
  if (input.availableTouched) {
    steps.push('set_card_balances')
  } else if (input.debtTouched && input.isDualPrimary) {
    steps.push('set_secondary_balance')
  }
  return steps
}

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
