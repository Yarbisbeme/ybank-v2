'use server'

import { Account } from '@/types'
import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { createAccountSchema, updateAccountSchema } from '@/lib/validation'
import { ACCOUNT_SELECT_QUERY, fetchAccounts } from '@/lib/queries/reads'
import { failure } from '@/i18n/action-errors'
import { dbErrorRef, zodErrorRef } from '@/shared/i18n/errors'
import type { Json } from '@/shared/supabase/database.types'



// =========================================================
// 1. GET ALL - Con Metadatos de Diseño
// =========================================================
export async function getAccounts() {
  return fetchAccounts(await createSupabaseClient())
}

// =========================================================
// 2. GET BY ID - Con Metadatos de Diseño
// =========================================================
export async function getAccountById(id: string) {
  const supabase = await createSupabaseClient()

  const { data, error } = await supabase
    .from('accounts')
    .select(ACCOUNT_SELECT_QUERY)
    .eq('id', id)
    .single()

  if (error) return null
  return JSON.parse(JSON.stringify(data)) as Account
}

// =========================================================
// 3. CREATE / 4. UPDATE
// =========================================================
// Both are one atomic call to Postgres (save_account, 20261202100000): the fields, the dollar side
// of a dual card and the balances, all or nothing. Here: validation of the form and the re-read.
async function saveAccount(payload: Json) {
  const supabase = await createSupabaseClient()
  const { data: saved, error } = await supabase.rpc('save_account', { p: payload })
  if (error) return failure(dbErrorRef(error))
  const { id, adjusted } = saved as { id: string; adjusted: boolean }

  const { data, error: readError } = await supabase.from('accounts').select(ACCOUNT_SELECT_QUERY).eq('id', id).single()
  if (readError) return failure(dbErrorRef(readError))
  return { success: true as const, adjusted, data: JSON.parse(JSON.stringify(data)) }
}

export async function createAccount(input: unknown) {
  const parsed = createAccountSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))
  return saveAccount(parsed.data as Json)
}

/** Only the keys sent change; balances only when an amount was sent. */
export async function updateAccount(accountId: string, input: unknown) {
  const parsed = updateAccountSchema.safeParse(input)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))
  return saveAccount({ ...parsed.data, id: accountId } as Json)
}

// =========================================================
// 5. ARCHIVE - Soft Delete
// =========================================================
// Archive / reactivate / delete go through Postgres (20261201380000): a dual card's dollar side
// follows its card, and deleting is refused when the account has any movement (archive it then).
export async function archiveAccount(accountId: string) {
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('archive_account', { p_account_id: accountId })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id: accountId } }
}

export async function reactivateAccount(accountId: string) {
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('reactivate_account', { p_account_id: accountId })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id: accountId } }
}

/** Only an account without movements; otherwise ybank.account_has_movements (archive it instead). */
export async function deleteAccount(accountId: string) {
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('delete_account', { p_account_id: accountId })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id: accountId } }
}
