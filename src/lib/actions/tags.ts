'use server'

import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { fetchTags } from '@/lib/queries/reads'
import { failure } from '@/i18n/action-errors'
import { dbErrorRef, errorRef } from '@/shared/i18n/errors'

// =========================================================
// 1. GET TAGS
// =========================================================
export async function getTags() {
  return fetchTags(await createSupabaseClient())
}

// =========================================================
// 2. CREATE TAG 
// =========================================================
export async function createTag(name: string) {
  const supabase = await createSupabaseClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return failure(errorRef('db.not_authenticated'))

  const { data, error } = await supabase.from('tags').insert({
    user_id: user.id,
    name: name.trim() 
  })
  .select('*') 
  .single() 

  if (error) return failure(dbErrorRef(error))
  
  return { success: true as const, data: JSON.parse(JSON.stringify(data)) }
}

// =========================================================
// 3. UPDATE TAG 
// =========================================================
export async function updateTag(id: string, newName: string) {
  const supabase = await createSupabaseClient()

  const { data, error } = await supabase
    .from('tags')
    .update({ name: newName.trim() })
    .eq('id', id)
    .select('*') // 💡 FIX: Pedimos que nos devuelva la etiqueta actualizada
    .single()

  if (error) return failure(dbErrorRef(error))

  return { success: true as const, data: JSON.parse(JSON.stringify(data)) }
}

// =========================================================
// 4. DELETE TAG
// =========================================================
export async function deleteTag(id: string) {
  const supabase = await createSupabaseClient()

  const { data, error } = await supabase
    .from('tags')
    .delete()
    .eq('id', id)
    .select('id') // 💡 Opcional: Devolver el ID borrado es buena práctica
    .single()
  
  if (error) return failure(dbErrorRef(error))
  
  return { success: true as const, data }
}