/**
 * Movimientos without a connection (doc 01 A.3): the filters are applied in memory over the
 * movements this device already has, instead of showing an unfiltered page under a filter.
 * The result is marked offline: it may be incomplete and the screen says so.
 */

export interface CachedMovementItem {
  id: string;
  name?: string | null;
  unit_price: number | string;
  quantity?: number | string | null;
  category_id?: string | null;
  category?: unknown;
}

export interface CachedMovement {
  id: string;
  date: string;
  type: string;
  /** The real type when an account view shows a transfer as its income or expense. */
  original_type?: string | null;
  description?: string | null;
  amount: number | string;
  category_id?: string | null;
  category?: unknown;
  items?: CachedMovementItem[] | null;
  tags?: Array<{ tag?: { id?: string } | null }> | null;
  is_split_child?: boolean;
  [key: string]: unknown;
}

export interface MovementFilters {
  type?: string | null;
  categoryId?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  tagId?: string | null;
  search?: string | null;
}

export interface OfflineMovementsPage {
  transactions: CachedMovement[];
  total: number;
  offline: true;
}

function matchesType(tx: CachedMovement, type: string): boolean {
  if (type === 'transfer') return (tx.original_type ?? tx.type) === 'transfer';
  return tx.type === type;
}

/** The rows a category filter shows for one movement: itself, or its items (same rule as list_transactions). */
function byCategory(tx: CachedMovement, categoryId: string): CachedMovement[] {
  const items = (tx.items ?? []).filter((item) => item.category_id === categoryId);
  if (items.length > 0) {
    return items.map((item) => ({
      ...tx,
      id: `${tx.id}-item-${item.id}`,
      amount: Number(item.unit_price) * Number(item.quantity || 1),
      category_id: item.category_id,
      category: item.category ?? tx.category,
      description: `${tx.description ?? ''} ↳ ${item.name || 'Desglose'}`.trim(),
      items: [],
      is_split_child: true,
      type: (tx.original_type ?? tx.type) === 'income' ? 'income' : 'expense',
    }));
  }
  return tx.category_id === categoryId ? [{ ...tx, items: [] }] : [];
}

export function filterCachedMovements(
  lists: CachedMovement[][],
  filters: MovementFilters,
  { page, pageSize }: { page: number; pageSize: number },
): OfflineMovementsPage {
  const byId = new Map<string, CachedMovement>();
  for (const list of lists) {
    for (const tx of list) {
      // Split-out rows only exist in category-filtered lists; they are rebuilt from the parent.
      if (tx.is_split_child || byId.has(tx.id)) continue;
      byId.set(tx.id, tx);
    }
  }

  const search = filters.search?.trim().toLowerCase();
  let rows = [...byId.values()].filter((tx) => {
    const day = tx.date.slice(0, 10);
    if (filters.startDate && day < filters.startDate) return false;
    if (filters.endDate && day > filters.endDate.slice(0, 10)) return false;
    if (filters.type && !matchesType(tx, filters.type)) return false;
    if (search && !(tx.description ?? '').toLowerCase().includes(search)) return false;
    if (filters.tagId && !(tx.tags ?? []).some((t) => t.tag?.id === filters.tagId)) return false;
    return true;
  });
  if (filters.categoryId) {
    const categoryId = filters.categoryId;
    rows = rows.flatMap((tx) => byCategory(tx, categoryId));
  }

  // Newest first, like the server; the sort is stable so same-day rows keep their cached order.
  rows.sort((a, b) => (a.date.slice(0, 10) < b.date.slice(0, 10) ? 1 : a.date.slice(0, 10) > b.date.slice(0, 10) ? -1 : 0));

  const start = (Math.max(1, page) - 1) * pageSize;
  return { transactions: rows.slice(start, start + pageSize), total: rows.length, offline: true };
}
