import type { CardNetwork } from '@/components/organisms/y-card';

/** A row of account_digit_aliases (20261207100000_debit_cards.sql). */
export interface DigitAliasRow {
  account_id: string;
  last4: string;
  /** learned (inbox), statement, manual (the person) or replaced (the account's own old digits). */
  source: string;
  is_current: boolean;
  network: string | null;
  expiry_date: string | null;
  created_at: string;
}

export interface DebitCard {
  last4: string;
  network: CardNetwork;
  /** MM/AA, or '' when unknown. */
  expiry: string;
}

export interface DebitCardView {
  /** The account's debit card: the row with is_current (one per account, by a unique index). */
  card: DebitCard | null;
  /** Digits the inbox learned for this account, offered as its card while it has none. */
  learned: string[];
  /** Digits it answered to before (a replaced or removed card, its own old digits), newest first. */
  history: string[];
}

const NETWORK_FROM_DB: Record<string, CardNetwork> = { visa: 'VISA', mastercard: 'Mastercard' };

export function debitCardOf(rows: DigitAliasRow[], accountId: string): DebitCardView {
  const mine = rows.filter((r) => r.account_id === accountId);
  const current = mine.find((r) => r.is_current) ?? null;
  const card = current
    ? { last4: current.last4, network: NETWORK_FROM_DB[current.network ?? ''] ?? '', expiry: current.expiry_date ?? '' }
    : null;
  const past = mine
    .filter((r) => !r.is_current && r.source !== 'learned')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    card,
    learned: card ? [] : mine.filter((r) => !r.is_current && r.source === 'learned').map((r) => r.last4),
    history: past.map((r) => r.last4),
  };
}

/** The network as save_account_card takes it ('' means none). */
export function toDbNetwork(network: CardNetwork): 'visa' | 'mastercard' | null {
  return network === 'VISA' ? 'visa' : network === 'Mastercard' ? 'mastercard' : null;
}

/** Whether the edited card differs from the saved one (null: none saved). */
export function debitCardChanged(edited: DebitCard, saved: DebitCard | null): boolean {
  return (
    !saved || edited.last4 !== saved.last4 || edited.network !== saved.network || edited.expiry !== saved.expiry
  );
}

/** A card is valid through the last day of its expiry month (MM/AA). */
export function cardExpired(expiry: string | null | undefined, today: Date = new Date()): boolean {
  const match = /^(\d{2})\/(\d{2})$/.exec(expiry ?? '');
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const nowYear = today.getFullYear();
  const nowMonth = today.getMonth() + 1;
  return year < nowYear || (year === nowYear && month < nowMonth);
}
