import PostalMime from 'postal-mime'

/**
 * Stage 1 (doc 06 §4): decode the raw email (MIME). postal-mime handles charsets,
 * quoted-printable, base64 and nested multiparts, and runs unchanged in Deno, Node and Workers.
 */

export interface DecodedEmail {
  /** Message-ID without angle brackets: the idempotency key for ingestion. */
  messageId: string | null
  fromAddress: string | null
  fromDomain: string | null
  subject: string
  /** Date header as ISO string, when present and valid. */
  sentAt: string | null
  html: string | null
  text: string | null
}

export async function decodeEmail(raw: string | ArrayBuffer | Uint8Array): Promise<DecodedEmail> {
  const email = await PostalMime.parse(raw)
  const fromAddress = email.from?.address?.toLowerCase().trim() || null
  const sent = email.date ? new Date(email.date) : null
  return {
    messageId: email.messageId ? email.messageId.replace(/^<|>$/g, '').trim() : null,
    fromAddress,
    fromDomain: fromAddress?.split('@')[1] ?? null,
    subject: (email.subject ?? '').trim(),
    sentAt: sent && !Number.isNaN(sent.getTime()) ? sent.toISOString() : null,
    html: email.html ?? null,
    text: email.text ?? null,
  }
}
