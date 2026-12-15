/**
 * Credit cards are shown and edited by what is left, not by what is owed (people ask "how much
 * do I have left?"). The stored balance stays signed (debt < 0) because net worth needs it;
 * these helpers only translate for display and for the form. The DB applies the same rule when
 * saving (set_account_available: balance = available - limit).
 */

const hasLimit = (limit: number | null | undefined): limit is number =>
  typeof limit === 'number' && Number.isFinite(limit) && limit > 0

/** What is left on the card: limit + balance (balance is negative while there is debt). */
export function availableCredit(balance: number, limit: number | null | undefined): number | null {
  return hasLimit(limit) ? limit + (Number(balance) || 0) : null
}

/** Debt as a positive amount (0 when the card is paid off or in favour). */
export function cardDebt(balance: number): number {
  return Math.max(0, -(Number(balance) || 0))
}

export interface CardFace {
  /** Big number on the card. */
  amount: number
  /** Small line under it, or null. */
  caption: { debt: number; limit: number } | null
}

/** What the card face shows: the available amount for credit cards with a limit, else the balance. */
export function cardFace(accountType: string | undefined, balance: number, limit?: number | null): CardFace {
  const available = accountType === 'credit_card' ? availableCredit(balance, limit) : null
  if (available === null) return { amount: Number(balance) || 0, caption: null }
  return { amount: available, caption: { debt: cardDebt(balance), limit: limit as number } }
}

// ---------------------------------------------------------------------------
// Dual-currency cards (doc 09). A card with a dollar balance is two accounts: the
// primary (its own currency, holds the limit) and the dollar side, whose
// linked_card_id points to the primary. The app shows ONE card. The amounts come
// from credit_card_summary (computed in Postgres); this only decides what to show.
// ---------------------------------------------------------------------------

/** Cards to list: the dollar side of a dual card lives inside its primary. */
export function visibleCards<T extends { linked_card_id?: string | null }>(accounts: T[]): T[] {
  return accounts.filter((account) => !account.linked_card_id)
}

/** The card an account belongs to: the primary for a dollar side, else itself. */
export function primaryCardIdOf(
  accountId: string,
  accounts: { id: string; linked_card_id?: string | null }[],
): string {
  return accounts.find((account) => account.id === accountId)?.linked_card_id || accountId
}

/** One row of public.credit_card_summary(). */
export interface CardSummaryRow {
  primary_id: string
  secondary_id: string | null
  currency: string
  credit_limit: number | null
  debt_primary: number
  debt_secondary: number
  favor_primary: number
  favor_secondary: number
  /** In the primary currency; NULL without a limit. Uses an exchange rate: approximate. */
  available: number | null
  used_percent: number | null
}

interface CreditFaceAmounts {
  currency: string
  debtPrimary: number
  /** Dollar side; only meaningful when hasSecondary. */
  debtSecondary: number
  favorPrimary: number
  favorSecondary: number
  hasSecondary: boolean
}

/**
 * What the card face leads with. "available" when it is known (a limit, and a
 * rate whenever there is dollar debt to convert); otherwise only the debts.
 * Money in favour is always shown apart, never as available (doc 09 §2).
 */
export type CreditFace =
  | ({ kind: 'available'; available: number } & CreditFaceAmounts)
  | ({ kind: 'debt' } & CreditFaceAmounts)

export function creditFaceFromSummary(row: CardSummaryRow, hasRate: boolean): CreditFace {
  const amounts: CreditFaceAmounts = {
    currency: row.currency,
    debtPrimary: Number(row.debt_primary) || 0,
    debtSecondary: Number(row.debt_secondary) || 0,
    favorPrimary: Number(row.favor_primary) || 0,
    favorSecondary: Number(row.favor_secondary) || 0,
    hasSecondary: Boolean(row.secondary_id),
  }
  const needsRate = amounts.debtSecondary > 0
  if (row.available === null || row.available === undefined || (needsRate && !hasRate)) {
    return { kind: 'debt', ...amounts }
  }
  return { kind: 'available', available: Number(row.available), ...amounts }
}

/**
 * The editor's card preview for a dual card: the face Cuentas shows, following the "available"
 * field while it is edited. A new limit moves only the available; editing the available itself
 * moves the peso debt by the same amount (the field's rule: debt follows available - limit). The
 * dollar side does not change here.
 */
export function previewCreditFace(
  face: CreditFace | null,
  shownAvailable: number | null,
  debtDelta: number,
): CreditFace | null {
  if (!face || face.kind !== 'available' || shownAvailable === null || !Number.isFinite(shownAvailable)) return face
  if (shownAvailable === face.available && debtDelta === 0) return face
  return { ...face, available: shownAvailable, debtPrimary: Math.max(0, face.debtPrimary + debtDelta) }
}
