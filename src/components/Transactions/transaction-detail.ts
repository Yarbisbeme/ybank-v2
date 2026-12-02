import type { Tag, TransactionFormData } from '@/types';

export type TransactionDetailKind =
  | 'transferOwn'
  | 'transferThirdParty'
  | 'expense'
  | 'income';

export interface TransactionDetailMeta {
  kind: TransactionDetailKind;
  showBreakdown: boolean;
  itemsTotal: number;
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

/**
 * Classifies movement kind and subtransaction breakdown in integer cents so transfers
 * with automatic tax items and itemized receipts are shown consistently.
 */
export function resolveDetailMeta(
  transaction: Pick<TransactionFormData, 'type' | 'transfer_to_account_id' | 'items'>,
): TransactionDetailMeta {
  const items = transaction.items ?? [];
  const kind: TransactionDetailKind =
    transaction.type === 'transfer'
      ? transaction.transfer_to_account_id
        ? 'transferOwn'
        : 'transferThirdParty'
      : transaction.type === 'income'
        ? 'income'
        : 'expense';

  const itemsTotalCents = items.reduce<number>((sum, item) => {
    const num = Number(item.unit_price ?? 0);
    return Number.isFinite(num) ? sum + Math.round(num * 100) : sum;
  }, 0);

  return {
    kind,
    showBreakdown: items.length > 0,
    itemsTotal: itemsTotalCents / 100,
  };
}
