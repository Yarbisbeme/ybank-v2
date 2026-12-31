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
  | 'too_many_rows'
  | 'too_many_movements';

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

export const IMPORT_MOVEMENT_FIELDS = [
  'account',
  'date',
  'type',
  'amount',
  'description',
  'category',
] as const;

export type ImportMovementField = (typeof IMPORT_MOVEMENT_FIELDS)[number];

/** One row of the "Movimientos" sheet, as the cells hold it (date as YYYY-MM-DD when readable). */
export interface ImportMovementRowInput {
  row: number;
  account: string | null;
  date: string | null;
  type: string | null;
  amount: string | null;
  description: string | null;
  category: string | null;
}

/** Both sheets of the template: either may be empty, not both. */
export interface WorkbookImportInput {
  accounts: ImportAccountRowInput[];
  movements: ImportMovementRowInput[];
}

export type WorkbookSheet = 'accounts' | 'movements';

export interface ImportWorkbookError extends ImportAccountError {
  sheet: WorkbookSheet;
}

/** What import_workbook says will happen to a movement row (see its migration). */
export type ImportMovementStatus = 'history' | 'new' | 'exists';

/** An account already in YBank that the file adds movements to: its balance before and after. */
export interface ImportWorkbookEffect {
  accountId: string;
  name: string;
  type: string;
  currency: string;
  balanceBefore: string;
  balanceAfter: string;
  availableBefore: string | null;
  availableAfter: string | null;
  newCount: number;
  historyCount: number;
  existsCount: number;
}

export interface ImportWorkbookRpcResult {
  ok: boolean;
  errors: ImportWorkbookError[];
  accounts: { count: number; created: string[] };
  movements: { count: number; history: number; new: number; exists: number; created: number };
  rows: { row: number; status: ImportMovementStatus }[];
  effects: ImportWorkbookEffect[];
}

export const MAX_IMPORT_MOVEMENTS = 2000;
