'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { getFirstError, recordCardStatementSchema } from '@/lib/validation'
import { dbErrorText } from '@/shared/supabase/errors'

/**
 * "Registrar corte": the minimum payment (only the bank knows it) and, optionally, the
 * statement balance for the card's last cutoff. record_card_statement() upserts per cutoff and
 * keeps what is not sent (doc 09 §4.2, T2).
 */
export async function recordCardStatement(payload: unknown) {
  const parsed = recordCardStatementSchema.safeParse(payload)
  if (!parsed.success) return { success: false as const, error: getFirstError(parsed.error) }

  const v = parsed.data
  const supabase = await createSupabaseClient()
  const { error } = await supabase.rpc('record_card_statement', {
    p: {
      card_id: v.cardId,
      minimum_payment_primary: v.minimumPrimary ?? null,
      minimum_payment_secondary: v.minimumSecondary ?? null,
      statement_balance_primary: v.statementPrimary ?? null,
      statement_balance_secondary: v.statementSecondary ?? null,
      source: 'manual',
    },
  })
  if (error) return { success: false as const, error: dbErrorText(error) }
  return { success: true as const }
}
