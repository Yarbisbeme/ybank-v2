import { serviceClient, RAW_BUCKET } from '../_shared/supabase.ts'
import { hasBearer, processBatch } from '../_shared/process.ts'
import { ADAPTERS } from '../../../src/features/ingestion/core/banks/index.ts'

// Thin Deno entry point: the logic (and its tests) live in ../_shared/process.ts.
const supabase = serviceClient(Deno.env)
const cronSecret = Deno.env.get('INGEST_CRON_SECRET') ?? ''

Deno.serve(async (req) => {
  if (!hasBearer(req, cronSecret)) return new Response('unauthorized', { status: 401 })
  try {
    const summary = await processBatch(
      {
        async readBatch(qty) {
          const { data, error } = await supabase.rpc('ingestion_read_batch', { p_qty: qty })
          if (error) throw error
          return data ?? []
        },
        async download(path) {
          const { data, error } = await supabase.storage.from(RAW_BUCKET).download(path)
          if (error || !data) throw error ?? new Error(`object not found: ${path}`)
          return new Uint8Array(await data.arrayBuffer())
        },
        async ingest(emailId, result, msgId) {
          const { data, error } = await supabase.rpc('ingest_bank_transaction', {
            p_email_id: emailId,
            p_result: result,
            p_msg_id: msgId,
          })
          if (error) throw error
          return data as string
        },
        async reportError(emailId, message) {
          await supabase.rpc('ingestion_report_error', { p_email_id: emailId, p_error: message })
        },
        async remove(path) {
          const { error } = await supabase.storage.from(RAW_BUCKET).remove([path])
          if (error) {
            console.error('raw email not deleted', path, error.message)
            throw error
          }
        },
        async listStaleRaw(qty) {
          const { data, error } = await supabase.rpc('ingestion_list_stale_raw', { p_qty: qty })
          if (error) throw error
          return data ?? []
        },
        async markRawDeleted(emailIds) {
          const { error } = await supabase.rpc('ingestion_mark_raw_deleted', { p_ids: emailIds })
          if (error) throw error
        },
      },
      ADAPTERS,
    )
    return new Response(JSON.stringify(summary), { headers: { 'content-type': 'application/json' } })
  } catch (error) {
    console.error('process-emails failed', error instanceof Error ? error.message : error)
    return new Response(JSON.stringify({ error: 'internal error' }), { status: 500 })
  }
})
