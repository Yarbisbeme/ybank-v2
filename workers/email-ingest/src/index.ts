import { markedHeaders } from '../../../src/features/ingestion/core/mime/oversized.ts'
import { signRequest } from '../../../src/features/ingestion/core/webhook-signature.ts'

/**
 * Cloudflare Email Worker (doc 06 §3): every email to <alias>@<domain> arrives here through an
 * Email Routing catch-all rule. It does nothing but sign the raw email and hand it to the
 * receive-email Edge Function, which stores and queues it.
 *
 * - Too big to be read -> only its headers go, marked: the person gets a notice in the Buzón.
 * - Unknown recipient (404) -> rejected, so the sender gets a bounce instead of silence.
 * - Any other failure -> thrown, so Email Routing reports a temporary failure and the sending
 *   server retries later: the email is not lost.
 */

export interface Env {
  RECEIVE_URL: string
  INGEST_WEBHOOK_SECRET: string
}

/** The part of Cloudflare's ForwardableEmailMessage this Worker uses. */
export interface IncomingEmail {
  readonly to: string
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  setReject(reason: string): void
}

/** Same limit as receive-email: bank notifications are a few KB. */
export const MAX_EMAIL_BYTES = 5 * 1024 * 1024

export async function forwardEmail(message: IncomingEmail, env: Env, fetcher: typeof fetch = fetch, now = Date.now): Promise<void> {
  const raw =
    message.rawSize > MAX_EMAIL_BYTES
      ? await markedHeaders(message.raw, message.rawSize)
      : new Uint8Array(await new Response(message.raw).arrayBuffer())
  const response = await fetcher(env.RECEIVE_URL, {
    method: 'POST',
    headers: { 'content-type': 'message/rfc822', ...(await signRequest(env.INGEST_WEBHOOK_SECRET, message.to, raw, now())) },
    body: raw,
  })
  if (response.status === 404) {
    message.setReject('Unknown recipient')
    return
  }
  if (!response.ok) throw new Error(`receive-email answered ${response.status}`)
}

const worker = {
  email: (message: IncomingEmail, env: Env) => forwardEmail(message, env),
}
export default worker
