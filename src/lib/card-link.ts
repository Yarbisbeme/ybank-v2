/**
 * Buzón (owner 2026-12-27): a debit card purchase names the CARD's digits, not the account's. When
 * YBank does not know them, the person can say which savings or checking account the card belongs
 * to (save_account_card makes them that account's debit card), so this email and the next ones
 * with those digits are recorded there. Matching itself stays in the database
 * (ingest_find_account); this only decides what the screen offers.
 */
import type { DigitAliasRow } from './debit-card';

interface AccountLike {
  id: string;
  name?: string | null;
  type?: string | null;
  currency?: string | null;
  is_active?: boolean | null;
  institution_id?: string | null;
  institution?: { name?: string | null } | null;
  last_4_digits?: string | null;
  linked_card_id?: string | null;
  color?: string | null;
}

type AliasLike = Pick<DigitAliasRow, 'account_id' | 'last4' | 'is_current'>;

export interface CardLinkTarget {
  accountId: string;
  name: string;
  bankName: string | null;
  /** Its card's colour, the mark the account picker shows. */
  color: string | null;
  /** At the bank that sent the email: offered first. */
  sameBank: boolean;
  /** The debit card it has now: linking replaces it (the old digits stay as history). */
  currentCard: string | null;
}

export interface CardLinkChoice {
  targets: CardLinkTarget[];
  /** Preselected only when a single account at that bank can take the card. */
  suggestedId: string | null;
}

/** Only savings and checking accounts carry a debit card (save_account_card). */
const CARD_ACCOUNT_TYPES = new Set(['savings', 'checking']);

export function cardLinkChoice(
  offer: { institutionId: string; currency: string },
  accounts: AccountLike[],
  aliases: AliasLike[],
): CardLinkChoice {
  const targets = accounts
    .filter(
      (a) =>
        a.is_active !== false &&
        CARD_ACCOUNT_TYPES.has(a.type ?? '') &&
        a.currency === offer.currency &&
        !a.linked_card_id,
    )
    .map((a) => ({
      accountId: a.id,
      name: (a.name ?? '').trim(),
      bankName: a.institution?.name?.trim() || null,
      color: a.color ?? null,
      sameBank: Boolean(offer.institutionId) && a.institution_id === offer.institutionId,
      currentCard: aliases.find((d) => d.account_id === a.id && d.is_current)?.last4 ?? null,
    }))
    .sort((a, b) => Number(b.sameBank) - Number(a.sameBank) || a.name.localeCompare(b.name, 'es'));
  const atBank = targets.filter((t) => t.sameBank);
  return { targets, suggestedId: atBank.length === 1 ? atBank[0].accountId : null };
}

/**
 * The one active account that now answers to these digits in that currency (its own number, its
 * card or digits it had before), as ingest_find_account would find it; null when none or several.
 * A pending email from before the card was linked can then just be recorded there.
 */
export function accountAnsweringTo(
  last4: string | null,
  currency: string,
  accounts: AccountLike[],
  aliases: AliasLike[],
): AccountLike | null {
  if (!last4 || !/^\d{4}$/.test(last4)) return null;
  const matches = accounts.filter(
    (a) =>
      a.is_active !== false &&
      a.currency === currency &&
      (a.last_4_digits === last4 || aliases.some((d) => d.account_id === a.id && d.last4 === last4)),
  );
  return matches.length === 1 ? matches[0] : null;
}
