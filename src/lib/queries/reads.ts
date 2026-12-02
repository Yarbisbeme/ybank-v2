import type { SupabaseClient } from '@supabase/supabase-js'
import { Operation, type Account, type Category, type CategoryTree, type SmartRateResult, type Tag } from '@/types'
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

export async function fetchTransactions(supabase: SupabaseClient, { page = 1, pageSize = 20, accountId, filters }: ExtendedGetTransactionsParams) {

    const from = (page - 1) * pageSize
    const to = from + pageSize - 1

    let transactionIdsFromItems: string[] = [];
    
    if (filters?.categoryId) {
        const { data: itemRows, error: itemError } = await supabase
            .from('transaction_items')
            .select('transaction_id')
            .eq('category_id', filters.categoryId);

        if (!itemError && itemRows) {
            transactionIdsFromItems = Array.from(
                new Set(itemRows.map(row => row.transaction_id).filter(Boolean))
            );
        }
    }

    const tagsJoin = filters?.tagId 
      ? `tags:transaction_tags!inner(tag:tags(id, name))` 
      : `tags:transaction_tags(tag:tags(id, name))`;      

    let selectString = `
      *,
      category:categories(name, icon, color),
      account:accounts!account_id(name, currency), 
      transfer_to_account:accounts!transfer_to_account_id(name, currency),
      ${tagsJoin}, 
      items:transaction_items(*, category:categories(id, name, icon)) 
    `;

    if (filters?.tagId) {
        selectString += `, transaction_tags!inner(tag_id)`
    }

    let query = supabase
        .from('transactions')
        .select(selectString, { count: 'exact' })
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        // Tiebreaker: movements saved in one statement share date and created_at, and without it
        // Postgres may return them in a different order on each query, so a page could repeat or
        // skip rows and a refetch could reorder the list (rows "leaving" and "entering").
        .order('id', { ascending: false })
        .range(from, to)
    
    if (accountId) {
        if (filters?.type === 'income') {
            query = query.or(`and(type.eq.income,account_id.eq.${accountId}),and(type.eq.transfer,transfer_to_account_id.eq.${accountId})`)
        } else if (filters?.type === 'expense') {
            query = query.or(`and(type.eq.expense,account_id.eq.${accountId}),and(type.eq.transfer,account_id.eq.${accountId})`)
        } else {
            query = query.or(`account_id.eq.${accountId},transfer_to_account_id.eq.${accountId}`)
            if (filters?.type) query = query.eq('type', filters.type)
        }
    } else {
        if (filters?.type) query = query.eq('type', filters.type)
    }

    if (filters?.categoryId) {
        if (transactionIdsFromItems.length > 0) {
            const idsString = transactionIdsFromItems.map(id => `id.eq.${id}`).join(',');
            query = query.or(`category_id.eq.${filters.categoryId},${idsString}`);
        } else {
            query = query.eq('category_id', filters.categoryId);
        }
    }

    if (filters?.startDate) query = query.gte('date', filters.startDate)
    if (filters?.tagId) query = query.eq('tags.tag_id', filters.tagId)
    if (filters?.endDate) {
        const endOfDay = filters.endDate.includes('T') ? filters.endDate : `${filters.endDate}T23:59:59.999Z`;
        query = query.lte('date', endOfDay)
    }
    if (filters?.search) query = query.ilike('description', `%${filters.search}%`)

    const { data, error, count } = await query

    if (error) {
        console.error('Error al traer transacciones:', error);
        throw new Error(dbErrorText(error)); 
    }

    // =================================================================
    // ✂️ MOTOR DE APLANAMIENTO ESTRICTO EN EL SERVIDOR (CORREGIDO)
    // =================================================================
    interface TransactionItem {
        id: string;
        transaction_id: string;
        category_id: string;
        name: string | null;
        description: string | null;
        unit_price: number;
        quantity: number;
        category?: { id?: string; name?: string | null; icon?: string | null; color?: string | null } | null;
    }

    interface DBTransaction {
        id: string;
        description: string | null;
        amount: number;
        type: string;
        category_id: string | null;
        date: string;
        created_at: string;
        category?: { id?: string; name?: string | null; icon?: string | null; color?: string | null } | null;
        items?: TransactionItem[]; 
        [key: string]: unknown;
    }

    let processedData: DBTransaction[] = [];

    if (data) {
        if (filters?.categoryId) {
            const transactions = (data as unknown) as DBTransaction[];

            for (const tx of transactions) {
                let addedAsChild = false;

                if (tx.items && tx.items.length > 0) {
                    const matchingItems = tx.items.filter((item: TransactionItem) => item.category_id === filters.categoryId);
                    
                    if (matchingItems.length > 0) {
                        matchingItems.forEach((item: TransactionItem) => {
                            processedData.push({
                                ...tx,
                                id: `${tx.id}-item-${item.id}`, 
                                amount: Number(item.unit_price) * Number(item.quantity || 1), 
                                category_id: item.category_id,
                                category: item.category || tx.category,
                                description: `${tx.description} ↳ ${item.name || 'Desglose'}`, 
                                items: [], // Destruimos los hijos para que la UI no dibuje el acordeón
                                is_split_child: true,
                                type: 'expense' 
                            });
                        });
                        addedAsChild = true; // Marcamos que ya procesamos esta rama
                    }
                }

                if (!addedAsChild && tx.category_id === filters.categoryId) {
                     processedData.push({ ...tx, items: [] });
                }
            }
        } else {
            processedData = (data as unknown) as DBTransaction[];
        }
    }

    return JSON.parse(JSON.stringify({ 
        transactions: processedData, 
        total: filters?.categoryId ? processedData.length : (count || 0) 
    }));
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
