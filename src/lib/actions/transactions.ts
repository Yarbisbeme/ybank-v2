'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { getSmartRate } from '@/services/rates'
import { ExtendedGetTransactionsParams } from '@/types/database.types'
import { saveTransactionSchema, getFirstError } from '@/lib/validation'
import { Operation } from '@/types/index'
import { sourceAmountForDestination } from '@/lib/transfer-amount'
import { fetchTransactions } from '@/lib/queries/reads'
import { z } from 'zod'
import type { Json } from '@/shared/supabase/database.types'
import { dbErrorText } from '@/shared/supabase/errors'

// ==========================================
// 1. GET TRANSACTIONS (Con Filtros y Paginación)
// ==========================================
export async function getTransactions(params: ExtendedGetTransactionsParams) {
    return fetchTransactions(await createSupabaseClient(), params)
}

export async function getTransactionById(id: string) {
  const supabase = await createSupabaseClient()
  const { data, error } = await supabase
      .from('transactions')
      .select(`
      *,
      tags:transaction_tags(tag:tags(*)),
      items:transaction_items(*, category:categories(id, name, icon)) 
      `)
      .eq('id', id)
      .single();

  if (error) throw new Error(dbErrorText(error));
  return JSON.parse(JSON.stringify(data));
}

// ==========================================
// 2. SAVE TRANSACTION (create or edit)
// ==========================================
// One atomic call: public.save_transaction() classifies the transfer, computes the DGII tax,
// writes the movement, rebuilds its automatic items and replaces the split and the tags.
// Nothing is left half-saved. For transfers, `amount` is what was sent before tax.
export async function saveTransaction(payload: unknown) {
    const parsed = saveTransactionSchema.safeParse(payload)
    if (!parsed.success) return { success: false, error: getFirstError(parsed.error) }

    const supabase = await createSupabaseClient()
    const built = await buildTransaction(parsed.data, supabase)
    if ('error' in built) return { success: false, error: built.error }

    const { data: id, error } = await supabase.rpc('save_transaction', { p_tx: built.tx })
    if (error) return { success: false, error: dbErrorText(error) }
    return { success: true, data: { id } }
}

/**
 * Review queue (doc 06 §3.3): records a bank email the app could not record by itself, with what
 * the person confirmed or corrected. confirm_inbound_email() saves it through save_transaction()
 * (same rules), marks the email as recorded and learns the card digits, in one transaction.
 */
export async function confirmInboundEmail(emailId: string, payload: unknown) {
    if (!z.string().uuid().safeParse(emailId).success) return { success: false, error: 'Correo inválido' }
    const parsed = saveTransactionSchema.safeParse(payload)
    if (!parsed.success) return { success: false, error: getFirstError(parsed.error) }
    if (parsed.data.id) return { success: false, error: 'Un correo crea un movimiento nuevo' }

    const supabase = await createSupabaseClient()
    const built = await buildTransaction(parsed.data, supabase)
    if ('error' in built) return { success: false, error: built.error }

    const { data: id, error } = await supabase.rpc('confirm_inbound_email', { p_email_id: emailId, p_tx: built.tx })
    if (error) return { success: false, error: dbErrorText(error) }
    return { success: true, data: { id } }
}

/** The p_tx jsonb that save_transaction() expects, from a validated form payload. */
async function buildTransaction(
    v: z.infer<typeof saveTransactionSchema>,
    supabase: Awaited<ReturnType<typeof createSupabaseClient>>,
): Promise<{ tx: Json } | { error: string }> {
    const isTransfer = v.type === 'transfer' || v.type === 'payment'
    const destination = isTransfer ? v.destinationAccountId || null : null

    // Cross-currency transfers need the destination amount. The app proposes a rate from the bank's
    // margins (getSmartRate); a rate sent by the user (from the bank's receipt) wins. The DB rejects
    // the save if the destination amount is missing.
    // A card payment may say what must ARRIVE (destinationAmount); then what leaves is derived
    // at the same rate (doc 09 P3).
    let amount = v.amount ?? null
    let targetAmount: number | null = null
    let exchangeRate: number | null = null
    if (destination) {
        const { data: accounts } = await supabase
            .from('accounts')
            .select('id, currency, institution_id')
            .in('id', [v.accountId, destination])
        const source = accounts?.find((a) => a.id === v.accountId)
        const target = accounts?.find((a) => a.id === destination)
        if (source && target && source.currency !== target.currency) {
            const operation: Operation = source.currency === 'USD' && target.currency === 'DOP' ? Operation.BUY : Operation.SELL
            const rate = v.exchangeRate ?? (await getSmartRate(source.institution_id || '', operation))?.rate
            if (rate) {
                exchangeRate = rate
                if (v.destinationAmount !== undefined) {
                    targetAmount = v.destinationAmount
                    amount = sourceAmountForDestination(v.destinationAmount, rate, source.currency, target.currency)
                } else if (amount !== null) {
                    targetAmount = Number((operation === Operation.BUY ? amount * rate : amount / rate).toFixed(2))
                }
            }
        } else if (v.destinationAmount !== undefined) {
            amount = v.destinationAmount
        }
    }
    if (amount === null) {
        return { error: 'No hay tasa de cambio: escribe la del comprobante.' }
    }

    return {
        tx: {
            id: v.id ?? null,
            type: v.type,
            account_id: v.accountId,
            transfer_to_account_id: destination,
            amount,
            target_amount: targetAmount,
            exchange_rate: exchangeRate,
            category_id: isTransfer ? null : v.categoryId || null,
            description: v.note ?? '',
            date: v.date.slice(0, 10),
            payment_method: v.paymentMethod ?? null,
            tag_ids: v.tagIds ?? [],
            items: isTransfer
                ? []
                : (v.items ?? []).map((item) => ({
                      name: item.name ?? '',
                      unit_price: item.unit_price,
                      category_id: item.category_id || null,
                  })),
        },
    }
}

// ==========================================
// 5. UPDATE SUBTRANSACTION
// ==========================================
export async function updateSubTransaction(itemId: string, input: { 
  name: string; 
  unit_price: number; 
  category_id: string;
  quantity: number;
}) {
  const supabase = await createSupabaseClient();
  
  const { error } = await supabase
    .from('transaction_items')
    .update({
      name: input.name,
      unit_price: input.unit_price,
      quantity: input.quantity,
      category_id: input.category_id
    })
    .eq('id', itemId);

  if (error) return { success: false, error: dbErrorText(error) };

  return { success: true };
}

// ==========================================
// 6. DELETE TRANSACTION
// ==========================================
// One statement in the DB: items and tags cascade, the balance trigger reverts the balances.
export async function deleteTransaction(id: string) {
    const supabase = await createSupabaseClient()
    const { error } = await supabase.rpc('delete_transaction', { p_id: id })
    if (error) return { success: false, error: dbErrorText(error) }
    return { success: true }
}
