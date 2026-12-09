import { statementPdf } from '../../../src/features/ingestion/core/mime/attachments.ts'

/**
 * statement-attachment (statements phase F): the PDF of a statement that arrived by email, for its
 * owner only, so the browser reads it (with its password when it has one; the password never
 * reaches the server). The raw email is kept only while its notice waits in the inbox.
 */
export interface AttachmentDeps {
  /** The signed-in user of a Supabase access token, or null. */
  userIdFromToken(token: string): Promise<string | null>
  email(id: string): Promise<{ user_id: string; status: string; reason_code: string | null; storage_path: string | null } | null>
  download(path: string): Promise<Uint8Array>
}

const PENDING = new Set(['needs_review', 'unknown_template', 'failed'])

const CORS: Record<string, string> = {
  // A bearer token, never cookies: any origin of the app (production, staging, previews) may ask.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const fail = (status: number, code: string) =>
  new Response(JSON.stringify({ error: code }), { status, headers: { ...CORS, 'content-type': 'application/json' } })

export async function handleStatementAttachment(req: Request, deps: AttachmentDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return fail(405, 'method_not_allowed')

  const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  const userId = token ? await deps.userIdFromToken(token) : null
  if (!userId) return fail(401, 'not_authenticated')

  let emailId: unknown
  try {
    emailId = ((await req.json()) as { emailId?: unknown }).emailId
  } catch {
    return fail(400, 'bad_request')
  }
  if (typeof emailId !== 'string' || !/^[0-9a-f-]{36}$/i.test(emailId)) return fail(400, 'bad_request')

  const email = await deps.email(emailId)
  // Someone else's email answers as if it did not exist.
  if (!email || email.user_id !== userId) return fail(404, 'inbound_email_not_found')
  if (email.reason_code !== 'statement_received' || !PENDING.has(email.status)) return fail(409, 'not_a_pending_statement')
  if (!email.storage_path) return fail(410, 'inbound_email_raw_gone')

  const pdf = await statementPdf(await deps.download(email.storage_path))
  if (!pdf) return fail(422, 'statement_pdf_missing')

  return new Response(pdf.bytes, {
    status: 200,
    headers: {
      ...CORS,
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${pdf.filename.replace(/["\\r\n]/g, '')}"`,
      'cache-control': 'no-store',
    },
  })
}
