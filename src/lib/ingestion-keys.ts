/**
 * Query keys for bank email ingestion (doc 06 §3.3). Server-written rows: refreshed on focus
 * and by DataVersionSync's invalidations of what they feed (movements, accounts).
 */
export const ingestionKeys = {
  all: ['ingestion'] as const,
  address: ['ingestion', 'address'] as const,
  /** Latest arrivals, for the forwarding status (no email content). */
  arrivals: ['ingestion', 'arrivals'] as const,
  /** Emails waiting for the person (review queue and its badge). */
  pending: ['ingestion', 'pending'] as const,
  /** The bank email behind a recorded movement (only its id). */
  ofMovement: (transactionId: string) => ['ingestion', 'of-movement', transactionId] as const,
  /** Card digits learned or added per account (account_digit_aliases). */
  digitAliases: ['ingestion', 'digit-aliases'] as const,
  /**
   * The visible text of one bank email. Its own root on purpose: QueryProvider never writes it
   * to IndexedDB (an email's text stays on the server, not on the device).
   */
  emailBody: (emailId: string) => ['inbound-email-body', emailId] as const,
}
