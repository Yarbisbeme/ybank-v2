'use server'


import { createSupabaseClient } from "../supabase/createServerClient"
import { fetchInstitutions } from '@/lib/queries/reads'

// =========================================================
// 1. GET INSTITUTIONS - Con colores para el selector
// =========================================================
export async function getInstitutions() {
  return fetchInstitutions(await createSupabaseClient())
}