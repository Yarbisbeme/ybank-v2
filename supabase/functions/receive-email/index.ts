import { serviceClient, RAW_BUCKET } from '../_shared/supabase.ts'
import { handleReceive } from '../_shared/receive.ts'

// Thin Deno entry point: the logic (and its tests) live in ../_shared/receive.ts.
const supabase = serviceClient(Deno.env)
const secret = Deno.env.get('INGEST_WEBHOOK_SECRET') ?? ''

Deno.serve((req) =>
  handleReceive(req, {
    secret,
    now: () => Date.now(),
    async storeRaw(path, raw) {
      const { error } = await supabase.storage.from(RAW_BUCKET).upload(path, raw, { contentType: 'message/rfc822', upsert: false })
      // Same path = same content hash: a repeated delivery is already stored.
      if (error && !/already exists|duplicate/i.test(error.message)) throw error
    },
    async removeRaw(path) {
      await supabase.storage.from(RAW_BUCKET).remove([path])
    },
    async receive(args) {
      const { data, error } = await supabase.rpc('ingestion_receive', {
        p_alias: args.alias,
        p_dedupe_key: args.dedupeKey,
        p_from: args.from,
        p_subject: args.subject,
        p_sent_at: args.sentAt,
        p_storage_path: args.storagePath,
      })
      if (error) throw error
      const row = (data as { email_id: string; is_new: boolean }[] | null)?.[0]
      return row ? { emailId: row.email_id, isNew: row.is_new } : null
    },
  }).catch((error) => {
    console.error('receive-email failed', error instanceof Error ? error.message : error)
    return new Response(JSON.stringify({ error: 'internal error' }), { status: 500 })
  }),
)
