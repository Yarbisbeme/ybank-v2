'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { saveScheduleSchema } from '@/lib/validation'
import { failure } from '@/i18n/action-errors'
import { dbErrorRef, zodErrorRef } from '@/shared/i18n/errors'

/**
 * Creates a rule that repeats a movement. save_schedule() is idempotent by client id, so a retry
 * after a dropped connection returns the same rule; if today is one of its dates, it also records
 * today's movement in the same transaction.
 */
export async function saveSchedule(payload: unknown) {
  const parsed = saveScheduleSchema.safeParse(payload)
  if (!parsed.success) return failure(zodErrorRef(parsed.error))
  const v = parsed.data
  const isTransfer = v.type === 'transfer'

  const supabase = await createSupabaseClient()
  const { data: id, error } = await supabase.rpc('save_schedule', {
    p_rule: {
      ...(v.id ? { id: v.id } : {}),
      client_id: v.clientId,
      type: v.type,
      account_id: v.accountId,
      transfer_to_account_id: isTransfer ? v.destinationAccountId ?? null : null,
      amount: v.amount,
      category_id: isTransfer ? null : v.categoryId ?? null,
      description: v.note ?? '',
      tag_ids: v.tagIds ?? [],
      mode: v.mode,
      frequency: v.frequency,
      weekdays: v.weekdays ?? null,
      month_day: v.monthDay ?? null,
      starts_on: v.startsOn,
      ends_on: v.endsOn ?? null,
      // Only an expense is split; an empty list keeps (or makes) the rule a plain one.
      items: v.type === 'expense'
        ? (v.items ?? []).map((part) => ({ name: part.name, category_id: part.categoryId, amount: part.amount }))
        : [],
    },
  })
  if (error) return failure(dbErrorRef(error))
  return { success: true as const, data: { id } }
}
