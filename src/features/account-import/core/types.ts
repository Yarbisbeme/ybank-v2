export const IMPORT_ACCOUNT_FIELDS = [
  'name',
  'type',
  'institution',
  'currency',
  'last4',
  'balance',
  'credit_limit',
  'available',
  'cutoff_day',
  'payoff_day',
  'debit_last4',
] as const;

export type ImportAccountField = (typeof IMPORT_ACCOUNT_FIELDS)[number];

export interface ImportAccountRowInput {
  row: number;
  name: string | null;
  type: string | null;
  institution: string | null;
  currency: string | null;
  last4: string | null;
  balance: string | null;
  credit_limit: string | null;
  available: string | null;
  cutoff_day: string | null;
  payoff_day: string | null;
  debit_last4: string | null;
}

export interface ImportAccountError {
  row: number;
  field: string;
  code: string;
  params?: Record<string, string | number>;
}

export interface ImportAccountsRpcResult {
  ok: boolean;
  errors: ImportAccountError[];
  count: number;
  created: string[];
}

export type AccountImportParseErrorCode =
  | 'unsupported_format'
  | 'unreadable_file'
  | 'missing_sheet'
  | 'missing_headers'
  | 'empty_rows'
  | 'too_many_rows';

export class AccountImportParseError extends Error {
  constructor(
    public readonly code: AccountImportParseErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'AccountImportParseError';
  }
}

export const MAX_IMPORT_ROWS = 100;
