// Filters that reach Movimientos through its address (a tag or category picked in the search, an
// account's ledger). The address owns only the keys it carries: when it changes, a key it gained
// is set, a key it lost is cleared, and the filters the person set on the screen (search, type,
// dates) are left alone. So removing one chip removes only that filter (audit A7).

export type FilterType = 'expense' | 'income' | 'transfer'

export interface AddressFilters {
  tagId?: string | null
  type?: FilterType | null
  accountId?: string | null
  categoryId?: string | null
  search?: string | null
}

type Params = Pick<URLSearchParams, 'get'>

const KEYS = ['tagId', 'type', 'accountId', 'categoryId', 'search'] as const
const TYPES = new Set(['expense', 'income', 'transfer'])

function read(params: Params, key: (typeof KEYS)[number]): string | null {
  // URLSearchParams already decodes; decoding again threw on a search with "%".
  const value = params.get(key)
  if (!value) return null
  if (key === 'type' && !TYPES.has(value)) return null
  return value
}

/**
 * The filter changes an address brings. With no previous address (the screen just opened) only
 * the keys present come back.
 */
export function filtersFromParams(next: Params, previous: Params | null = null): AddressFilters {
  const filters: Record<string, string | null> = {}
  for (const key of KEYS) {
    const value = read(next, key)
    if (value) filters[key] = value
    else if (previous && read(previous, key)) filters[key] = null
  }
  return filters as AddressFilters
}
