import type { SupabaseClient } from '@supabase/supabase-js'
import { Operation, type Account, type Category, type CategoryTree, type SmartRateResult, type Tag, type Transaction } from '@/types'
import type { ExtendedGetTransactionsParams } from '@/types/database.types'
import { PROFILE_COLUMNS } from '@/lib/profile-columns'
import { dbErrorText } from '@/shared/supabase/errors'

/**
 * Read queries shared by the server (Server Actions, server layouts) and the browser (TanStack
 * hooks). Each one receives the Supabase client of its caller: the same query, one definition.
 * The browser reads directly instead of through Server Actions, which Next.js runs one at a time
 * per client: one slow or failing read used to hold up every other read behind it.
 * RLS applies the same way on both sides (both clients carry the user's session).
 */

export const ACCOUNT_SELECT_QUERY = `
  *,
  institution:institutions (
    id, name, logo_url, brand_color_primary, brand_color_secondary,
    card_pattern, text_theme, exchange_rate_adjustment, bank_code
  )
`;

export async function fetchAccounts(supabase: SupabaseClient): Promise<Account[]> {

  try {
    const { data, error } = await supabase
      .from('accounts')
      .select(ACCOUNT_SELECT_QUERY)
      .eq('is_active', true)
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Error al traer cuentas:', error);
      throw new Error(dbErrorText(error)); // 💡 DEBE SER THROW
    }
    return JSON.parse(JSON.stringify(data)) as Account[]

  } catch (error) {
    console.error('Error de red/Supabase:', error);
    throw error; // 💡 ESTO ES VITAL: Le dice a TanStack que la petición falló, para que conserve la caché
  }
}

export async function fetchTags(supabase: SupabaseClient): Promise<Tag[]> {
  const { data, error } = await supabase
    .from('tags')
    .select('*')
    .order('name', { ascending: true })

  if (error) {
    console.error('Error fetching tags:', error)
    return []
  }
  return JSON.parse(JSON.stringify(data)) as Tag[]
}

export async function fetchCategories(supabase: SupabaseClient): Promise<CategoryTree[]> {

  // Traemos el catálogo de categorías fijas del sistema
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    // Opcional: podrías filtrar aquí por un "is_system = true" 
    // si en algún momento decides soportar ambas cosas.
    .order('name', { ascending: true })

  if (error) {
    console.error('Error fetching categories:', error)
    return []
  }

  const allCategories = data as Category[]
  
  const parents = allCategories.filter(c => !c.parent_id)
  
  const tree: CategoryTree[] = parents.map(parent => ({
    ...parent,
    subcategories: allCategories.filter(child => child.parent_id === parent.id)
  }))

  return JSON.parse(JSON.stringify(tree))
}

export async function fetchInstitutions(supabase: SupabaseClient) {

  const { data, error } = await supabase
    .from('institutions')
    .select('*')
    .order('name')

  if (error) return []
  return JSON.parse(JSON.stringify(data))
}

/** A row of list_transactions(): `type` is how the list shows it; `original_type`, the real one. */
export type ListedTransaction = Transaction & { original_type: Transaction['type']; is_split_child?: boolean }

/**
 * The movements list. Postgres decides everything (list_transactions, 20261202140000): the filters,
 * the items a category shows, how a transfer is seen from an account, the order and the total.
 */
export async function fetchTransactions(supabase: SupabaseClient, { page = 1, pageSize = 20, accountId, filters }: ExtendedGetTransactionsParams) {
  const { data, error } = await supabase.rpc('list_transactions', {
    p_account_id: accountId || undefined,
    p_type: filters?.type || undefined,
    p_category_id: filters?.categoryId || undefined,
    p_tag_id: filters?.tagId || undefined,
    p_start_date: filters?.startDate || undefined,
    p_end_date: filters?.endDate || undefined,
    p_search: filters?.search || undefined,
    p_limit: pageSize,
    p_offset: (Math.max(1, page) - 1) * pageSize,
  })
  if (error) throw new Error(dbErrorText(error))
  return data as unknown as { transactions: ListedTransaction[]; total: number }
}

/** The signed-in user's profile (only the columns that may reach the browser). */
export async function fetchProfile(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .single()

  if (error) throw error
  return data
}

/**
 * The bank's USD rate (market rate +/- its spread), computed in Postgres (exchange_rate_quote).
 * Null when there is no recent market rate: callers show currencies apart instead of guessing.
 */
export async function fetchRateQuote(
  supabase: SupabaseClient,
  institutionId: string,
  operation: Operation = Operation.SELL,
): Promise<SmartRateResult | null> {
  const { data, error } = await supabase.rpc('exchange_rate_quote', {
    p_institution: institutionId,
    p_operation: operation,
  })
  if (error) throw new Error(dbErrorText(error))
  if (!data) return null
  const quote = data as Record<string, unknown>
  return {
    rate: Number(quote.rate),
    baseRate: Number(quote.baseRate),
    margin: Number(quote.margin),
    operation: quote.operation === Operation.BUY ? Operation.BUY : Operation.SELL,
    institutionName: typeof quote.institutionName === 'string' ? quote.institutionName : '',
    rateDate: typeof quote.rateDate === 'string' ? quote.rateDate : undefined,
  }
}
