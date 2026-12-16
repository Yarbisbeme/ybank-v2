import type { CurrencyCode, MoneySignMode } from '@/components/atoms/money-format';
import { cardSideOf } from '@/lib/card-currency';
import type { Account, Tag, TransactionFormData } from '@/types';

export type TransactionDetailKind =
  | 'transferOwn'
  | 'transferThirdParty'
  | 'expense'
  | 'income';

/** A movement as the lists give it: `type` is how that list shows it, `original_type` the real one. */
export type MovementRow = TransactionFormData & {
  original_type?: string | null;
  origin?: string | null;
};

/**
 * The real movement behind a list row. Inside an account a transfer is listed as income or spending;
 * read as such, its receipt (and the form) would be another movement. One that came in also carries
 * what arrived instead of what left, so it has to be read whole before it can be edited.
 */
export function movementOfRow(row: MovementRow): { movement: MovementRow; whole: boolean } {
  if (row.original_type !== 'transfer' || row.type === 'transfer') return { movement: row, whole: true };
  return { movement: { ...row, type: 'transfer' }, whole: row.type !== 'income' };
}

export type ReceiptPartLabel =
  | { key: 'sent' | 'unnamed' }
  | { key: 'tax'; rate: string | null }
  | { key: 'name'; name: string };

export interface ReceiptPart {
  id: string;
  label: ReceiptPartLabel;
  amount: number | string;
}

export interface ReceiptView {
  kind: TransactionDetailKind;
  /** Where the paper goes: out from under the card, into it, or from one card to the other. */
  direction: 'out' | 'in' | 'between';
  sign: MoneySignMode;
  currency: CurrencyCode;
  /** The cards as the person knows them: the dollar side of a dual card is that same card. */
  sourceCardId: string;
  destinationCardId: string | null;
  parts: ReceiptPart[];
  /** Only between currencies: what arrived, at the rate that was saved. */
  arrived: { amount: number; currency: CurrencyCode; rate: number | null } | null;
  fromEmail: boolean;
  fromStatement: boolean;
  fromSchedule: boolean;
}

type RawTagEntry = string | { tag?: { id?: string; name?: string } | null; id?: string; name?: string };

/** Resolves unique readable tag names from joined DB rows or raw tag ID lists. */
export function extractTransactionTagNames(
  rawTags: RawTagEntry[] | undefined,
  catalogTags: Tag[] = [],
): string[] {
  if (!rawTags || rawTags.length === 0) {
    return [];
  }

  const byId = new Map(catalogTags.map((tag) => [tag.id, tag.name]));
  const seen = new Set<string>();
  const names: string[] = [];

  for (const entry of rawTags) {
    let resolved: string | undefined;
    if (typeof entry === 'string') {
      resolved = byId.get(entry);
    } else if (entry && typeof entry === 'object') {
      if (entry.tag?.name) {
        resolved = entry.tag.name;
      } else if (entry.name) {
        resolved = entry.name;
      } else if (entry.tag?.id) {
        resolved = byId.get(entry.tag.id);
      } else if (entry.id) {
        resolved = byId.get(entry.id);
      }
    }

    const trimmed = resolved?.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      names.push(trimmed);
    }
  }

  return names;
}

const SENT_ITEM = 'Monto Transferido';
const TAX_ITEM = /^Comisión DGII(?:\s*\(([^)]+)\))?/;

/** The lines the database writes by itself are worded by the app; the person's own are shown as they are. */
function partLabel(item: { name?: string | null; tax_rule_id?: string | null }, isTransfer: boolean): ReceiptPartLabel {
  const name = item.name?.trim() ?? '';
  if (isTransfer && name === SENT_ITEM) return { key: 'sent' };
  const tax = TAX_ITEM.exec(name);
  if (isTransfer && (tax || item.tax_rule_id)) return { key: 'tax', rate: tax?.[1] ?? null };
  return name ? { key: 'name', name } : { key: 'unnamed' };
}

/** What a movement's receipt says and how its paper meets the person's cards. */
export function receiptView(
  movement: MovementRow,
  accounts: Pick<Account, 'id' | 'currency' | 'linked_card_id'>[],
): ReceiptView {
  const isTransfer = movement.type === 'transfer';
  const destinationId = isTransfer ? movement.transfer_to_account_id || null : null;
  const kind: TransactionDetailKind = isTransfer
    ? destinationId
      ? 'transferOwn'
      : 'transferThirdParty'
    : movement.type === 'income'
      ? 'income'
      : 'expense';

  const currencyOf = (id: string | null, joined?: { currency?: CurrencyCode } | null) =>
    accounts.find((a) => a.id === id)?.currency ?? joined?.currency;
  const currency = currencyOf(movement.account_id, movement.account) ?? 'DOP';
  const arrivedIn = destinationId ? currencyOf(destinationId, movement.transfer_to_account) : undefined;

  const items = movement.items ?? [];
  // A plain transfer has a single automatic line that only repeats its amount.
  const parts =
    isTransfer && items.length < 2
      ? []
      : items.map((item, index) => ({
          id: item.id ?? String(index),
          label: partLabel(item as { name?: string | null; tax_rule_id?: string | null }, isTransfer),
          amount: item.unit_price ?? 0,
        }));
  // Both automatic lines are written at once, so they come in any order: what was sent goes first.
  if (isTransfer) parts.sort((a, b) => Number(b.label.key === 'sent') - Number(a.label.key === 'sent'));

  return {
    kind,
    direction: kind === 'transferOwn' ? 'between' : kind === 'income' ? 'in' : 'out',
    sign: kind === 'income' ? 'positive' : kind === 'transferOwn' ? 'none' : 'negative',
    currency,
    sourceCardId: cardSideOf(movement.account_id, accounts).cardId,
    destinationCardId: destinationId ? cardSideOf(destinationId, accounts).cardId : null,
    parts,
    arrived:
      arrivedIn && arrivedIn !== currency && movement.target_amount
        ? { amount: movement.target_amount, currency: arrivedIn, rate: movement.exchange_rate || null }
        : null,
    fromEmail: movement.origin === 'email_auto' || movement.origin === 'email_reviewed',
    fromStatement: movement.origin === 'statement',
    fromSchedule: movement.origin === 'scheduled',
  };
}
