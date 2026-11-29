import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Service-role client for the ingestion functions. Prefers the new secret key (SUPABASE_SECRET_KEYS,
 * JSON) and falls back to the legacy service_role key; both are injected by Supabase.
 */
export function serviceClient(env: { get(name: string): string | undefined }): SupabaseClient {
  const url = env.get('SUPABASE_URL')
  let key = env.get('SUPABASE_SERVICE_ROLE_KEY')
  const secretKeys = env.get('SUPABASE_SECRET_KEYS')
  if (secretKeys) {
    try {
      key = (JSON.parse(secretKeys) as Record<string, string>).default ?? key
    } catch {
      // keep the legacy key
    }
  }
  if (!url || !key) throw new Error('missing SUPABASE_URL or service key')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export const RAW_BUCKET = 'inbound-emails'
