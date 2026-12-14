import { decodeEmail } from '../../../src/features/ingestion/core/mime/decode.ts'
import { aliasFromRecipient, sha256Hex, verifyRequest } from '../../../src/features/ingestion/core/webhook-signature.ts'

/**
 * receive-email (doc 06 §3): verify the Worker's signature, store the raw email untouched,
 * register it in the inbox and queue it. It does NOT parse: answering fast is what matters,
 * and a parser bug must never lose an email.
 */

/** Bank notifications are a few KB; this only stops abuse. */
export const MAX_EMAIL_BYTES = 5 * 1024 * 1024

export interface ReceiveArgs {
  alias: string
  dedupeKey: string
  from: string | null
  subject: string
  sentAt: string | null
  storagePath: string
}

export interface ReceiveDeps {
  secret: string
  now(): number
  /** Must succeed when the same path already holds the same email (repeated delivery). */
  storeRaw(path: string, raw: Uint8Array): Promise<void>
  removeRaw(path: string): Promise<void>
  /** ingestion_receive(); null when the alias belongs to nobody. */
  receive(args: ReceiveArgs): Promise<{ emailId: string; isNew: boolean } | null>
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export async function handleReceive(req: Request, deps: ReceiveDeps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' })
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > MAX_EMAIL_BYTES) {
    console.log('Dropping oversized email (declared):', declared, 'bytes')
    return json(200, { dropped: true, reason: 'too large' })
  }

  const raw = new Uint8Array(await req.arrayBuffer())
  if (raw.byteLength === 0) return json(400, { error: 'empty body' })
  if (raw.byteLength > MAX_EMAIL_BYTES) {
    console.log('Dropping oversized email (actual):', raw.byteLength, 'bytes')
    return json(200, { dropped: true, reason: 'too large' })
  }

  const verified = await verifyRequest(deps.secret, req.headers, raw, deps.now())
  if (!verified.ok) return json(401, { error: verified.reason })

  const alias = aliasFromRecipient(verified.recipient)
  if (!alias) return json(404, { error: 'unknown recipient' })

  const hash = await sha256Hex(raw)
  const email = await decodeEmail(raw)
  const storagePath = `${alias}/${hash}.eml`

  // Stored before anything else: from here on the email cannot be lost.
  await deps.storeRaw(storagePath, raw)
  const row = await deps.receive({
    alias,
    dedupeKey: email.messageId ?? `sha256:${hash}`,
    from: email.fromAddress,
    subject: email.subject.slice(0, 500),
    sentAt: email.sentAt,
    storagePath,
  })
  if (!row) {
    await deps.removeRaw(storagePath)
    return json(404, { error: 'unknown recipient' })
  }
  return json(row.isNew ? 201 : 200, row)
}
