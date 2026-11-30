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
  | { kind: 'gmail_confirmation'; at: string }
  | { kind: 'receiving'; lastReceivedAt: string }

/** What the forwarding has shown so far, from the emails that arrived (any order). */
export function forwardingStatus(rows: { received_at: string; reason: string | null }[]): ForwardingStatus {
  const latest = (list: typeof rows) =>
    list.reduce<string | null>((max, r) => (max === null || r.received_at > max ? r.received_at : max), null)
  const bankEmails = rows.filter((r) => r.reason !== GMAIL_CONFIRMATION_REASON)
  const lastBank = latest(bankEmails)
  if (lastBank) return { kind: 'receiving', lastReceivedAt: lastBank }
  const lastConfirmation = latest(rows)
  if (lastConfirmation) return { kind: 'gmail_confirmation', at: lastConfirmation }
  return { kind: 'waiting' }
}
