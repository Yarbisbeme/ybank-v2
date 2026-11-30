/**
 * Signature between the Cloudflare Email Worker and the receive-email Edge Function (doc 06 §3).
 * HMAC-SHA256 over "timestamp.recipient.sha256(body)" with a shared secret: the function only
 * accepts emails the Worker forwarded, for the recipient it says, recently (no replays).
 * Web Crypto only, so it runs unchanged in Workers, Deno and Node.
 */

export const SIGNATURE_HEADER = 'x-ybank-signature'
export const TIMESTAMP_HEADER = 'x-ybank-timestamp'
export const RECIPIENT_HEADER = 'x-ybank-recipient'
/** Seconds a signed request stays valid (clock skew + retries). */
export const SIGNATURE_TOLERANCE_S = 300

const encoder = new TextEncoder()

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function sha256Hex(body: Uint8Array): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', body as BufferSource))
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)))
}

/** Constant-time comparison of two hex strings. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function signature(secret: string, timestamp: string, recipient: string, body: Uint8Array): Promise<string> {
  return `v1=${await hmacHex(secret, `${timestamp}.${recipient.trim().toLowerCase()}.${await sha256Hex(body)}`)}`
}

export async function signRequest(secret: string, recipient: string, body: Uint8Array, nowMs: number): Promise<Record<string, string>> {
  if (!secret) throw new Error('signing secret is empty')
  const timestamp = String(Math.floor(nowMs / 1000))
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [RECIPIENT_HEADER]: recipient,
    [SIGNATURE_HEADER]: await signature(secret, timestamp, recipient, body),
  }
}

export type VerifyResult = { ok: true; recipient: string } | { ok: false; reason: string }

export async function verifyRequest(
  secret: string,
  headers: Headers,
  body: Uint8Array,
  nowMs: number,
): Promise<VerifyResult> {
  if (!secret) return { ok: false, reason: 'server has no signing secret' }
  const timestamp = headers.get(TIMESTAMP_HEADER) ?? ''
  const recipient = headers.get(RECIPIENT_HEADER) ?? ''
  const given = headers.get(SIGNATURE_HEADER) ?? ''
  if (!/^\d{1,12}$/.test(timestamp) || !recipient || !given) return { ok: false, reason: 'missing signature headers' }
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_S) return { ok: false, reason: 'stale signature' }
  if (!sameHex(given, await signature(secret, timestamp, recipient, body))) return { ok: false, reason: 'bad signature' }
  return { ok: true, recipient }
}

/** "K3f9a8b2c1d4+algo@ybankapp.com" -> "k3f9a8b2c1d4"; null when it cannot be one of our aliases. */
export function aliasFromRecipient(recipient: string): string | null {
  const local = recipient.trim().toLowerCase().split('@')[0]?.split('+')[0] ?? ''
  return /^[a-z0-9]{12}$/.test(local) ? local : null
}
