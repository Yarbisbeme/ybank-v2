/**
 * Query keys for accounts. Every key starts with 'accounts', so invalidating ['accounts'] after
 * saving, archiving or reactivating refreshes the active list and the archived one together.
 */
export const accountKeys = {
  all: ['accounts'] as const,
  /** Archived accounts with their movement counts ("Cuentas archivadas"). */
  archived: ['accounts', 'archived'] as const,
};
