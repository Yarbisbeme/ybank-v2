'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { ExtendedGetTransactionsParams } from '@/types/database.types'
import { saveTransactionSchema } from '@/lib/validation'
import { fetchTransactions } from '@/lib/queries/reads'
import { z } from 'zod'
import type { Json } from '@/shared/supabase/database.types'
import { dbErrorText } from '@/shared/supabase/errors'
import { failure } from '@/i18n/action-errors'
import { dbErrorRef, errorRef, zodErrorRef, type ErrorRef } from '@/shared/i18n/errors'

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
    if (!parsed.success) return failure(zodErrorRef(parsed.error))

    const supabase = await createSupabaseClient()
    const built = buildTransaction(parsed.data)
    if ('error' in built) return failure(built.error)

    const { data: id, error } = await supabase.rpc('save_transaction', { p_tx: built.tx })
    if (error) return failure(dbErrorRef(error))
    return { success: true as const, data: { id } }
}

/**
 * Review queue (doc 06 §3.3): records a bank email the app could not record by itself, with what
 * the person confirmed or corrected. confirm_inbound_email() saves it through save_transaction()
 * (same rules), marks the email as recorded and learns the card digits, in one transaction.
 */
export async function confirmInboundEmail(emailId: string, payload: unknown) {
    if (!z.string().uuid().safeParse(emailId).success) return failure(errorRef('validation.emailInvalid'))
    const parsed = saveTransactionSchema.safeParse(payload)
    if (!parsed.success) return failure(zodErrorRef(parsed.error))
    if (parsed.data.id) return failure(errorRef('action.emailCreatesNew'))

    const supabase = await createSupabaseClient()
    const built = buildTransaction(parsed.data)
    if ('error' in built) return failure(built.error)

    const { data: id, error } = await supabase.rpc('confirm_inbound_email', { p_email_id: emailId, p_tx: built.tx })
    if (error) return failure(dbErrorRef(error))
    return { success: true as const, data: { id } }
}

/**
 * The p_tx jsonb that save_transaction() expects, from a validated form payload.
 * Cross-currency transfers send what they know: the amount that leaves, or what must arrive
 * (destinationAmount, e.g. a card payment, doc 09 P3), plus the receipt's rate if the person typed
 * it. save_transaction() derives the other side in Postgres, at the bank's rate when no rate is
 * given, and refuses when there is no rate at all.
 */
function buildTransaction(v: z.infer<typeof saveTransactionSchema>): { tx: Json } | { error: ErrorRef } {
    const isTransfer = v.type === 'transfer' || v.type === 'payment'
    const destination = isTransfer ? v.destinationAccountId || null : null
    // What must arrive wins over the amount typed, as before.
    const targetAmount = destination && v.destinationAmount !== undefined ? v.destinationAmount : null
    const amount = targetAmount !== null ? null : v.amount ?? null
    if (amount === null && targetAmount === null) {
        return { error: errorRef('validation.amountRequired') }
    }
    const exchangeRate = destination ? v.exchangeRate ?? null : null

    return {
        tx: {
            id: v.id ?? null,
            // Only for a new movement: save_transaction returns the existing one on a retry.
            client_id: v.id ? null : v.clientId ?? null,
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

  if (error) return failure(dbErrorRef(error));

  return { success: true as const };
}

// ==========================================
// 6. DELETE TRANSACTION
// ==========================================
// One statement in the DB: items and tags cascade, the balance trigger reverts the balances.
export async function deleteTransaction(id: string) {
    const supabase = await createSupabaseClient()
    const { error } = await supabase.rpc('delete_transaction', { p_id: id })
    if (error) return failure(dbErrorRef(error))
    return { success: true as const }
}
