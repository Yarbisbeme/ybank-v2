'use server'

import { CategoryTree } from '@/types'
import { createSupabaseClient } from '@/lib/supabase/createServerClient'
import { fetchCategories } from '@/lib/queries/reads'

// =========================================================
// 1. GET CATEGORIES (El Árbol Fijo 🌳)
// =========================================================
export async function getCategories(): Promise<CategoryTree[]> {
  return fetchCategories(await createSupabaseClient())
}