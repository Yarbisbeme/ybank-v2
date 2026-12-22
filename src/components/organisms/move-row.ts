import type { CurrencyCode, MoneySignMode } from '@/components/atoms/money-format';
import type { MoneyTone } from '@/components/atoms/Money';

export interface MoveSubItem {
  id?: string;
  name?: string;
  unit_price?: string | number;
  category?: { name?: string } | null;
}

/**
 * What the second line of a move says, as a key plus a name: each app words it in its language
 * (\"Hacia Ahorro\" / \"To Savings\"). A category name is the user's own data and is shown as is.
 */
export type MoveSubtitle =
  | { key: 'uncategorized' | 'split' | 'transfer' }
  /** The category already names the move in its title: the second line keeps only the account. */
  | { key: 'plain' }
  | { key: 'from' | 'to'; name: string | null }
  | { key: 'between'; from: string; to: string }
  | { key: 'category'; name: string };

export interface MoveRowData {
  id?: string;
  type: string;
  original_type?: string;
  /** Where the movement came from ('scheduled': a programmed rule recorded it). */
  origin?: string | null;
  description: string;
  date: string;
  amount: number;
  target_amount?: number;
  account_id: string;
  transfer_to_account_id?: string | null;
  is_split_child?: boolean;
  category?: {
    id?: string;
    name: string;
    icon?: string | null;
    color?: string | null;
  } | null;
  account?: {
    id?: string;
    name: string;
    currency?: CurrencyCode;
  } | null;
  transfer_to_account?: {
    id?: string;
    name: string;
    currency?: CurrencyCode;
  } | null;
  items?: MoveSubItem[];
}

/**
 * What a move is called, the same in the list, the receipt and the search (audit M8, MV1): its
 * description, or else its category, or else a key each app words as "no description".
 */
export type MoveTitle =
  | { key: 'description'; text: string }
  | { key: 'category'; name: string }
  | { key: 'untitled' };

export function resolveMoveTitle(tx: {
  description?: string | null;
  type: string;
  original_type?: string | null;
  is_split_child?: boolean | null;
  category?: { name?: string | null } | null;
}): MoveTitle {
  const text = tx.description?.trim();
  if (text) return { key: 'description', text };
  const isTransfer = !tx.is_split_child && (tx.original_type ?? tx.type) === 'transfer';
  const name = tx.category?.name?.trim();
  if (!isTransfer && name) return { key: 'category', name };
  return { key: 'untitled' };
}

export interface MovePresentation {
  title: MoveTitle;
  displayType: 'income' | 'expense' | 'transfer';
  displayAmount: number;
  displayCurrency: CurrencyCode;
  sign: MoneySignMode;
  tone: MoneyTone;
  subtitle: MoveSubtitle;
  /** Local date (YYYY-MM-DD); each app formats it in its language. */
  isoDate: string;
  itemCount: number;
  /** The account's name, only when showAccountName asked for it (never for transfers). */
  accountSuffix: string | null;
  items: MoveSubItem[];
}

export interface MovePresentationOptions {
  showAccountName?: boolean;
}

/** Computes display amount, sign, tone, and local date for a transaction row. */
export function resolveMovePresentation(
  tx: MoveRowData,
  activeAccountId?: string | null,
  options?: MovePresentationOptions,
): MovePresentation {
  const isSplitChild = Boolean(tx.is_split_child);
  const rawType = tx.original_type ?? tx.type;
  const isTransfer = !isSplitChild && rawType === 'transfer';
  const isReceiver =
    isTransfer &&
    Boolean(activeAccountId) &&
    tx.transfer_to_account_id === activeAccountId;

  const displayAmount = isSplitChild
    ? tx.amount
    : isReceiver
      ? (tx.target_amount ?? tx.amount)
      : tx.amount;

  const displayType: 'income' | 'expense' | 'transfer' = isSplitChild
    ? 'expense'
    : isTransfer
      ? isReceiver
        ? 'income'
        : activeAccountId && tx.account_id === activeAccountId
          ? 'expense'
          : 'transfer'
      : tx.type === 'income'
        ? 'income'
        : 'expense';

  const sign: MoneySignMode =
    displayType === 'income'
      ? 'positive'
      : displayType === 'expense'
        ? 'negative'
        : 'none';

  const tone: MoneyTone =
    displayType === 'income'
      ? 'income'
      : displayType === 'expense'
        ? 'expense'
        : 'muted';

  const displayCurrency: CurrencyCode =
    (isReceiver ? tx.transfer_to_account?.currency : tx.account?.currency) ??
    'DOP';

  const items = isReceiver || isSplitChild ? [] : (tx.items ?? []);
  const isoDate = tx.date.split('T')[0];

  const title = resolveMoveTitle(tx);
  let subtitle: MoveSubtitle = { key: 'uncategorized' };
  if (isReceiver) {
    subtitle = { key: 'from', name: tx.account?.name || null };
  } else if (isTransfer && !activeAccountId && tx.account?.name && tx.transfer_to_account?.name) {
    subtitle = { key: 'between', from: tx.account.name, to: tx.transfer_to_account.name };
  } else if (isTransfer && tx.transfer_to_account?.name) {
    subtitle = { key: 'to', name: tx.transfer_to_account.name };
  } else if (tx.category?.name) {
    subtitle = title.key === 'category' ? { key: 'plain' } : { key: 'category', name: tx.category.name };
  } else if (items.length > 0) {
    subtitle = { key: 'split' };
  } else if (isTransfer) {
    subtitle = { key: 'transfer' };
  }

  const accountSuffix =
    options?.showAccountName && !isTransfer && tx.account?.name ? tx.account.name : null;

  return {
    title,
    displayType,
    displayAmount,
    displayCurrency,
    sign,
    tone,
    subtitle,
    isoDate,
    itemCount: items.length,
    accountSuffix,
    items,
  };
}
