import type { ParsedWorkbookSheet } from '@/features/statements/browser/read-spreadsheet';
import { parseDecimalString, parseSpreadsheetDate } from '@/features/statements/core/spreadsheet';
import {
  AccountImportParseError,
  MAX_IMPORT_MOVEMENTS,
  MAX_IMPORT_ROWS,
  type ImportAccountField,
  type ImportAccountRowInput,
  type ImportMovementField,
  type ImportMovementRowInput,
  type WorkbookImportInput,
} from './types';

const HEADER_TO_FIELD: Record<string, ImportAccountField> = {
  // Spanish
  nombre: 'name',
  cuenta: 'name',
  tipo: 'type',
  banco: 'institution',
  institucion: 'institution',
  entidad: 'institution',
  moneda: 'currency',
  divisa: 'currency',
  'ultimos 4 digitos': 'last4',
  'ultimos 4': 'last4',
  'ultimos cuatro digitos': 'last4',
  digitos: 'last4',
  'saldo actual': 'balance',
  saldo: 'balance',
  balance: 'balance',
  'limite de credito': 'credit_limit',
  limite: 'credit_limit',
  disponible: 'available',
  'saldo disponible': 'available',
  'dia de corte': 'cutoff_day',
  corte: 'cutoff_day',
  'dia de pago': 'payoff_day',
  pago: 'payoff_day',
  'tarjeta de debito': 'debit_last4',
  debito: 'debit_last4',
  'digitos debito': 'debit_last4',
  // English
  name: 'name',
  account: 'name',
  type: 'type',
  bank: 'institution',
  institution: 'institution',
  currency: 'currency',
  'last 4 digits': 'last4',
  'last 4': 'last4',
  last4: 'last4',
  'current balance': 'balance',
  'credit limit': 'credit_limit',
  limit: 'credit_limit',
  available: 'available',
  'available balance': 'available',
  'cutoff day': 'cutoff_day',
  'cut off day': 'cutoff_day',
  'payoff day': 'payoff_day',
  'payment day': 'payoff_day',
  'due day': 'payoff_day',
  'debit card': 'debit_last4',
  debit: 'debit_last4',
  'debit last4': 'debit_last4',
};

const TYPE_LABEL_TO_CODE: Record<string, string> = {
  ahorro: 'savings',
  ahorros: 'savings',
  'cuenta de ahorro': 'savings',
  'cuenta de ahorros': 'savings',
  savings: 'savings',
  corriente: 'checking',
  'cuenta corriente': 'checking',
  checking: 'checking',
  'tarjeta de credito': 'credit_card',
  'tarjeta credito': 'credit_card',
  credito: 'credit_card',
  'credit card': 'credit_card',
  credit_card: 'credit_card',
  inversion: 'investment',
  inversiones: 'investment',
  investment: 'investment',
  efectivo: 'cash',
  cartera: 'cash',
  cash: 'cash',
};

const PREFERRED_SHEET_NAMES = new Set(['cuentas', 'accounts']);
const MOVEMENT_SHEET_NAMES = new Set(['movimientos', 'movements', 'transacciones', 'transactions']);

const MOVEMENT_HEADER_TO_FIELD: Record<string, ImportMovementField> = {
  // Spanish
  cuenta: 'account',
  fecha: 'date',
  tipo: 'type',
  monto: 'amount',
  importe: 'amount',
  valor: 'amount',
  descripcion: 'description',
  concepto: 'description',
  detalle: 'description',
  categoria: 'category',
  // English
  account: 'account',
  date: 'date',
  type: 'type',
  amount: 'amount',
  description: 'description',
  category: 'category',
};

const MOVEMENT_TYPE_TO_CODE: Record<string, string> = {
  ingreso: 'income',
  ingresos: 'income',
  entrada: 'income',
  income: 'income',
  gasto: 'expense',
  gastos: 'expense',
  egreso: 'expense',
  salida: 'expense',
  expense: 'expense',
};
const IGNORED_SHEET_NAMES = new Set([
  'como llenarla',
  'how to fill',
  'instrucciones',
  'instructions',
  'listas',
  'lists',
]);

/** Lowercase, trim, strip accents, and collapse spacing for forgiving header/sheet matching. */
export function normalizeLookupKey(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function cellToTrimmedString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Translates localized account type labels ("Ahorro", "Tarjeta de crédito") to DB enum values.
 * Unrecognized strings are sent verbatim so Postgres reports them on the row.
 */
export function normalizeAccountType(raw: string | null): string | null {
  if (!raw) return null;
  const key = normalizeLookupKey(raw);
  return TYPE_LABEL_TO_CODE[key] ?? raw;
}

function mapHeaderRow(headerRow: unknown[]): Map<ImportAccountField, number> {
  const columns = new Map<ImportAccountField, number>();
  for (let col = 0; col < headerRow.length; col += 1) {
    const field = HEADER_TO_FIELD[normalizeLookupKey(headerRow[col])];
    if (field && !columns.has(field)) {
      columns.set(field, col);
    }
  }
  return columns;
}

function pickAccountsSheet(sheets: ParsedWorkbookSheet[]): {
  sheet: ParsedWorkbookSheet;
  columns: Map<ImportAccountField, number>;
} {
  if (sheets.length === 0) {
    throw new AccountImportParseError('missing_sheet');
  }

  const preferred = sheets.find((s) => PREFERRED_SHEET_NAMES.has(normalizeLookupKey(s.name)));
  if (preferred) {
    const cols = mapHeaderRow(preferred.rows[0] ?? []);
    if (!cols.has('name') || !cols.has('type') || !cols.has('currency')) {
      throw new AccountImportParseError('missing_headers');
    }
    return { sheet: preferred, columns: cols };
  }

  for (const sheet of sheets) {
    if (IGNORED_SHEET_NAMES.has(normalizeLookupKey(sheet.name))) continue;
    const cols = mapHeaderRow(sheet.rows[0] ?? []);
    if (cols.has('name') && cols.has('type') && cols.has('currency')) {
      return { sheet, columns: cols };
    }
  }

  throw new AccountImportParseError(
    sheets.some((s) => !IGNORED_SHEET_NAMES.has(normalizeLookupKey(s.name)))
      ? 'missing_headers'
      : 'missing_sheet',
  );
}

function accountRowsFromSheet(
  sheet: ParsedWorkbookSheet,
  columns: Map<ImportAccountField, number>,
): ImportAccountRowInput[] {
  const rows: ImportAccountRowInput[] = [];

  for (let i = 1; i < sheet.rows.length; i += 1) {
    const rawRow = sheet.rows[i];
    if (!Array.isArray(rawRow)) continue;

    const get = (field: ImportAccountField): string | null => {
      const idx = columns.get(field);
      return idx === undefined ? null : cellToTrimmedString(rawRow[idx]);
    };

    const rowData: ImportAccountRowInput = {
      row: i + 1,
      name: get('name'),
      type: normalizeAccountType(get('type')),
      institution: get('institution'),
      currency: get('currency'),
      last4: get('last4'),
      balance: get('balance'),
      credit_limit: get('credit_limit'),
      available: get('available'),
      cutoff_day: get('cutoff_day'),
      payoff_day: get('payoff_day'),
      debit_last4: get('debit_last4'),
    };

    const hasAnyValue = Object.entries(rowData).some(
      ([key, value]) => key !== 'row' && value !== null,
    );
    if (!hasAnyValue) continue;

    rows.push(rowData);
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new AccountImportParseError('too_many_rows');
    }
  }

  return rows;
}

/**
 * Extracts raw account rows from parsed workbook sheets, preserving exact 1-based Excel row numbers.
 * Never performs financial calculations: every monetary cell stays verbatim for Postgres.
 */
export function extractAccountImportRows(sheets: ParsedWorkbookSheet[]): ImportAccountRowInput[] {
  const { sheet, columns } = pickAccountsSheet(sheets);
  const rows = accountRowsFromSheet(sheet, columns);
  if (rows.length === 0) {
    throw new AccountImportParseError('empty_rows');
  }
  return rows;
}

/** "Ingreso"/"Gasto" (any case, either language) to the DB type; anything else goes verbatim. */
export function normalizeMovementType(raw: string | null): string | null {
  if (!raw) return null;
  return MOVEMENT_TYPE_TO_CODE[normalizeLookupKey(raw)] ?? raw;
}

function mapMovementHeaderRow(headerRow: unknown[]): Map<ImportMovementField, number> {
  const columns = new Map<ImportMovementField, number>();
  for (let col = 0; col < headerRow.length; col += 1) {
    const field = MOVEMENT_HEADER_TO_FIELD[normalizeLookupKey(headerRow[col])];
    if (field && !columns.has(field)) {
      columns.set(field, col);
    }
  }
  return columns;
}

function hasMovementHeaders(columns: Map<ImportMovementField, number>): boolean {
  return columns.has('account') && columns.has('date') && columns.has('amount');
}

/**
 * The cell as the person wrote it, made readable for Postgres: a date (Excel serial or day/month/
 * year) becomes YYYY-MM-DD and an amount loses its thousands separators. What cannot be read goes
 * verbatim, so the database reports it on its row. No arithmetic: the amount stays a string.
 */
function movementDate(raw: unknown): string | null {
  return parseSpreadsheetDate(raw, 'DD/MM/YYYY') ?? cellToTrimmedString(raw);
}

function movementAmount(raw: unknown): string | null {
  const parsed = parseDecimalString(raw);
  if (!parsed) return cellToTrimmedString(raw);
  return parsed.sign < 0 ? `-${parsed.positiveDecimal}` : parsed.positiveDecimal;
}

function movementRowsFromSheet(
  sheet: ParsedWorkbookSheet,
  columns: Map<ImportMovementField, number>,
): ImportMovementRowInput[] {
  const rows: ImportMovementRowInput[] = [];

  for (let i = 1; i < sheet.rows.length; i += 1) {
    const rawRow = sheet.rows[i];
    if (!Array.isArray(rawRow)) continue;

    const raw = (field: ImportMovementField): unknown => {
      const idx = columns.get(field);
      return idx === undefined ? null : rawRow[idx];
    };
    const text = (field: ImportMovementField) => cellToTrimmedString(raw(field));

    const rowData: ImportMovementRowInput = {
      row: i + 1,
      account: text('account'),
      date: movementDate(raw('date')),
      type: normalizeMovementType(text('type')),
      amount: movementAmount(raw('amount')),
      description: text('description'),
      category: text('category'),
    };

    const hasAnyValue = Object.entries(rowData).some(
      ([key, value]) => key !== 'row' && value !== null,
    );
    if (!hasAnyValue) continue;

    rows.push(rowData);
    if (rows.length > MAX_IMPORT_MOVEMENTS) {
      throw new AccountImportParseError('too_many_movements');
    }
  }

  return rows;
}

function findAccountsSheet(
  sheets: ParsedWorkbookSheet[],
): { sheet: ParsedWorkbookSheet; columns: Map<ImportAccountField, number> } | null {
  const preferred = sheets.find((s) => PREFERRED_SHEET_NAMES.has(normalizeLookupKey(s.name)));
  if (preferred) {
    const cols = mapHeaderRow(preferred.rows[0] ?? []);
    if (!cols.has('name') || !cols.has('type') || !cols.has('currency')) {
      throw new AccountImportParseError('missing_headers');
    }
    return { sheet: preferred, columns: cols };
  }
  for (const sheet of sheets) {
    const key = normalizeLookupKey(sheet.name);
    if (IGNORED_SHEET_NAMES.has(key) || MOVEMENT_SHEET_NAMES.has(key)) continue;
    const cols = mapHeaderRow(sheet.rows[0] ?? []);
    if (cols.has('name') && cols.has('type') && cols.has('currency')) {
      return { sheet, columns: cols };
    }
  }
  return null;
}

function findMovementsSheet(
  sheets: ParsedWorkbookSheet[],
  accountsSheet: ParsedWorkbookSheet | null,
): { sheet: ParsedWorkbookSheet; columns: Map<ImportMovementField, number> } | null {
  const preferred = sheets.find((s) => MOVEMENT_SHEET_NAMES.has(normalizeLookupKey(s.name)));
  if (preferred) {
    const cols = mapMovementHeaderRow(preferred.rows[0] ?? []);
    if (!hasMovementHeaders(cols)) {
      throw new AccountImportParseError('missing_headers');
    }
    return { sheet: preferred, columns: cols };
  }
  for (const sheet of sheets) {
    if (sheet === accountsSheet || IGNORED_SHEET_NAMES.has(normalizeLookupKey(sheet.name))) continue;
    const cols = mapMovementHeaderRow(sheet.rows[0] ?? []);
    if (hasMovementHeaders(cols)) {
      return { sheet, columns: cols };
    }
  }
  return null;
}

/**
 * Reads both sheets of the template: "Cuentas" and "Movimientos". Either may be empty or missing
 * (movements of accounts already in YBank need no Cuentas sheet), but the file must bring something.
 */
export function extractWorkbookImport(sheets: ParsedWorkbookSheet[]): WorkbookImportInput {
  if (sheets.length === 0) {
    throw new AccountImportParseError('missing_sheet');
  }
  const accountsSheet = findAccountsSheet(sheets);
  const movementsSheet = findMovementsSheet(sheets, accountsSheet?.sheet ?? null);

  if (!accountsSheet && !movementsSheet) {
    throw new AccountImportParseError(
      sheets.some((s) => !IGNORED_SHEET_NAMES.has(normalizeLookupKey(s.name)))
        ? 'missing_headers'
        : 'missing_sheet',
    );
  }

  const accounts = accountsSheet ? accountRowsFromSheet(accountsSheet.sheet, accountsSheet.columns) : [];
  const movements = movementsSheet
    ? movementRowsFromSheet(movementsSheet.sheet, movementsSheet.columns)
    : [];

  if (accounts.length === 0 && movements.length === 0) {
    throw new AccountImportParseError('empty_rows');
  }
  return { accounts, movements };
}

/** Display-only formatter for preview cells; falls back cleanly to raw input without computing sums. */
export function formatPreviewMoney(raw: string | null, currency: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  const curr = currency?.trim().toUpperCase();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return curr === 'DOP' || curr === 'USD' ? `${curr} ${trimmed}` : trimmed;
  }

  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(trimmed));

  return curr === 'DOP' || curr === 'USD' ? `${curr} ${formatted}` : formatted;
}

export function stripYbankPrefix(code: string): string {
  return code.replace(/^ybank\./, '');
}
