'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { ProfileUpdateInput } from '@/types'
import { PROFILE_COLUMNS } from '@/lib/profile-columns'
import { fetchProfile } from '@/lib/queries/reads'
import { getFirstError, profileUpdateSchema } from '@/lib/validation'
import { dbErrorText } from '@/shared/supabase/errors'

export async function getProfile() {
  const supabase = await createSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  
  if (!user) throw new Error('No autorizado')
  return JSON.parse(JSON.stringify(await fetchProfile(supabase, user.id)))
}

export async function updateProfile(payload: ProfileUpdateInput) {
  // Validated and whitelisted: before, fields not copied by hand (goal, phone, bio) were silently
  // dropped while the screen said "saved" (audit spec 24).
  const parsed = profileUpdateSchema.safeParse(payload)
  if (!parsed.success) return { success: false, error: getFirstError(parsed.error) }

  const supabase = await createSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return { success: false, error: 'No autorizado' }

  const { theme_preference, ...fields } = parsed.data
  // Only defined fields are sent; "auto" is not a column value (it lives in the browser).
  const updateData = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
  if (theme_preference && theme_preference !== 'auto') updateData.theme_preference = theme_preference

  const { data, error } = await supabase
    .from('profiles')
    .update(updateData)
    .eq('id', user.id)
    .select(PROFILE_COLUMNS) 
    .single()

  if (error) return { success: false, error: dbErrorText(error) }
  
  return { success: true, data: JSON.parse(JSON.stringify(data)) }
}