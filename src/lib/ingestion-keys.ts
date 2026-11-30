/**
 * Query keys for bank email ingestion (doc 06 §3.3). Server-written rows: refreshed on focus
 * and by DataVersionSync's invalidations of what they feed (movements, accounts).
 */
export const ingestionKeys = {
  all: ['ingestion'] as const,
  address: ['ingestion', 'address'] as const,
  /** Latest arrivals, for the forwarding status (no email content). */
  arrivals: ['ingestion', 'arrivals'] as const,
}
