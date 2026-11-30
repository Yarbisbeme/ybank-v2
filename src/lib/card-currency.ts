/**
 * Picking a card and its currency in the movement form (doc 09 §3.2, T4c). A dual-currency
 * card is two accounts (the dollar side's linked_card_id points to the primary); people choose
 * the card once and then DOP | USD, and the movement is saved to the matching account.
 */

interface LinkedAccount {
  id: string
  currency: string
  linked_card_id?: string | null
}

export type CardSideKey = 'primary' | 'secondary'

export interface CardSideOption {
  side: CardSideKey
  currency: string
  accountId: string
}

/** Currencies an account offers: two for a dual card (primary first), else one. */
export function sidesOf(accountId: string, accounts: LinkedAccount[]): CardSideOption[] {
  const account = accounts.find((a) => a.id === accountId)
  if (!account) return []
  const sides: CardSideOption[] = [{ side: 'primary', currency: account.currency, accountId: account.id }]
  const secondary = accounts.find((a) => a.linked_card_id === account.id)
  if (secondary) sides.push({ side: 'secondary', currency: secondary.currency, accountId: secondary.id })
  return sides
}

/** For editing: the card a stored account belongs to and which side it is. */
export function cardSideOf(
  accountId: string,
  accounts: LinkedAccount[],
): { cardId: string; side: CardSideKey } {
  const account = accounts.find((a) => a.id === accountId)
  if (account?.linked_card_id) return { cardId: account.linked_card_id, side: 'secondary' }
  return { cardId: accountId, side: 'primary' }
}

/** For saving: the account behind the chosen card and side. */
export function accountForSide(cardId: string, side: CardSideKey, accounts: LinkedAccount[]): string {
  return sidesOf(cardId, accounts).find((s) => s.side === side)?.accountId ?? cardId
}

/**
 * What the destination receives for what leaves, at `rate` (DOP per USD). Same conversion the
 * server applies when saving a transfer between currencies; shown as "Llega ≈".
 */
export function arrivingAmount(
  amount: number,
  rate: number,
  sourceCurrency: string,
  destinationCurrency: string,
): number {
  if (sourceCurrency === destinationCurrency) return amount
  const raw = sourceCurrency === 'USD' ? amount * rate : amount / rate
  return Math.round(raw * 100) / 100
}
