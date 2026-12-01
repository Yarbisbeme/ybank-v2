'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { ProfileUpdateInput } from '@/types'
import { PROFILE_COLUMNS } from '@/lib/profile-columns'
import { fetchProfile } from '@/lib/queries/reads'
import { profileUpdateSchema } from '@/lib/validation'
import { failure } from '@/i18n/action-errors'
import { dbErrorRef, errorRef, zodErrorRef } from '@/shared/i18n/errors'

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
  if (!parsed.success) return failure(zodErrorRef(parsed.error))

  const supabase = await createSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) return failure(errorRef('auth.unauthorized'))

  // Only defined fields are sent ("auto" already became "system" in the schema).
  const updateData = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined))

  const { data, error } = await supabase
    .from('profiles')
    .update(updateData)
    .eq('id', user.id)
    .select(PROFILE_COLUMNS) 
    .single()

  if (error) return failure(dbErrorRef(error))
  
  return { success: true as const, data: JSON.parse(JSON.stringify(data)) }
}