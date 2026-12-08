/**
 * Bank email ingestion as seen by the person (doc 06 §3.3). The pipeline lives in the DB and
 * the Edge Functions; these helpers only decide what the screens show.
 */

/** The address to forward bank emails to, or null before the alias exists. */
export function ingestionAddress(alias: string | null | undefined, domain: string): string | null {
  return alias ? `${alias}@${domain}` : null
}

/** Gmail's "confirm forwarding" email: it proves the address works but is not a bank email. */
export const GMAIL_CONFIRMATION_REASON = 'gmail_forwarding_confirmation'

export type ForwardingStatus =
  | { kind: 'waiting' }
  /** confirmationUrl: Gmail's link to confirm the forwarding, when the email had a valid one. */
  | { kind: 'gmail_confirmation'; at: string; confirmationUrl: string | null }
  | { kind: 'receiving'; lastReceivedAt: string }

const GMAIL_CONFIRMATION_HOSTS = new Set(['mail-settings.google.com', 'mail.google.com'])

/**
 * Only an https Gmail settings link under /mail/ is offered as a button. The DB already stores
 * nothing else (parser, function and a CHECK, backend #96); checked again because it becomes a
 * link the person clicks.
 */
export function isGmailConfirmationUrl(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && GMAIL_CONFIRMATION_HOSTS.has(url.hostname) && url.pathname.startsWith('/mail/')
  } catch {
    return false
  }
}

interface ArrivalRow {
  received_at: string
  reason: string | null
  confirmation_url?: string | null
}

/** What the forwarding has shown so far, from the emails that arrived (any order). */
export function forwardingStatus(rows: ArrivalRow[]): ForwardingStatus {
  const newestFirst = [...rows].sort((a, b) => (a.received_at < b.received_at ? 1 : -1))
  const newest = newestFirst[0]
  if (!newest) return { kind: 'waiting' }
  // A Gmail confirmation newer than every bank email means a forwarding was (re)set up and waits
  // for the person: someone who already received bank emails and adds a new address (prod,
  // 2026-12-08: the owner's copied emails hid the button) must still see "Confirmar en Gmail".
  if (newest.reason !== GMAIL_CONFIRMATION_REASON) return { kind: 'receiving', lastReceivedAt: newest.received_at }
  const lastBankIndex = newestFirst.findIndex((r) => r.reason !== GMAIL_CONFIRMATION_REASON)
  const pending = lastBankIndex === -1 ? newestFirst : newestFirst.slice(0, lastBankIndex)
  const lastConfirmation = newest
  const withLink = pending.find((r) => isGmailConfirmationUrl(r.confirmation_url))
  return {
    kind: 'gmail_confirmation',
    at: lastConfirmation.received_at,
    confirmationUrl: withLink?.confirmation_url ?? null,
  }
}
