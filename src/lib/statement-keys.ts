/**
 * Query keys for imported bank statements & spreadsheet reconciliations.
 */
export const statementKeys = {
  all: ['statements'] as const,
  byAccount: (accountId: string) => ['statements', 'account', accountId] as const,
}
