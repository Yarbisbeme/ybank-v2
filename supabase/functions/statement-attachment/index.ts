import { serviceClient, RAW_BUCKET } from '../_shared/supabase.ts'
import { handleStatementAttachment } from '../_shared/attachment.ts'

// Thin Deno entry point: the logic (and its tests) live in ../_shared/attachment.ts.
const supabase = serviceClient(Deno.env)

Deno.serve((req) =>
  handleStatementAttachment(req, {
    async userIdFromToken(token) {
      const { data, error } = await supabase.auth.getUser(token)
      return error ? null : (data.user?.id ?? null)
    },
    async email(id) {
      const { data, error } = await supabase
        .from('inbound_emails')
        .select('user_id, status, reason_code, storage_path')
        .eq('id', id)
        .maybeSingle()
      if (error) throw error
      return data
    },
    async download(path) {
      const { data, error } = await supabase.storage.from(RAW_BUCKET).download(path)
      if (error || !data) throw error ?? new Error(`object not found: ${path}`)
      return new Uint8Array(await data.arrayBuffer())
    },
  }),
)
