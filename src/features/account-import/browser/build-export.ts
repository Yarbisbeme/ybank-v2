import type { Locale } from '@/shared/i18n/locales';
import { toArrayBuffer } from './save-xlsx';

/** An account as the export reads it from the database (amounts as Postgres sends them). */
export interface ExportAccount {
  id: string;
  name: string;
  type: string;
  currency: string;
  institution_id: string | null;
  last_4_digits: string | null;
  current_balance: number | string | null;
  credit_limit: number | string | null;
  cutoff_day: number | null;
  payoff_day: number | null;
  is_active: boolean | null;
}

export interface ExportMovement {
  date: string;
  type: string;
  amount: number | string;
  target_amount: number | string | null;
  description: string | null;
  account_id: string;
  transfer_to_account_id: string | null;
  category_id: string | null;
  is_balance_adjustment: boolean | null;
}

export interface BuildExportOptions {
  locale: Locale;
  accounts: ExportAccount[];
  movements: ExportMovement[];
  bankNames: Map<string, string>;
  categoryNames: Map<string, string>;
  /** Today in RD as YYYY-MM-DD, for the file name. */
  today: string;
}

interface ExportCopy {
  fileName: (today: string) => string;
  accountsSheet: string;
  movementsSheet: string;
  accountHeaders: string[];
  movementHeaders: string[];
  accountTypes: Record<string, string>;
  movementTypes: Record<string, string>;
  adjustment: string;
  active: string;
  archived: string;
}

const COPY: Record<Locale, ExportCopy> = {
  es: {
    fileName: (today) => `ybank-datos-${today}.xlsx`,
    accountsSheet: 'Cuentas',
    movementsSheet: 'Movimientos',
    accountHeaders: [
      'Nombre', 'Tipo', 'Banco', 'Moneda', 'Últimos 4 dígitos', 'Saldo actual', 'Límite de crédito',
      'Día de corte', 'Día de pago', 'Estado',
    ],
    movementHeaders: [
      'Fecha', 'Cuenta', 'Tipo', 'Monto', 'Moneda', 'Descripción', 'Categoría', 'Cuenta destino', 'Monto recibido',
    ],
    accountTypes: {
      savings: 'Ahorro', checking: 'Corriente', credit_card: 'Tarjeta de crédito', investment: 'Inversión', cash: 'Efectivo',
    },
    movementTypes: { income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia', payment: 'Pago de tarjeta' },
    adjustment: 'Ajuste de saldo',
    active: 'Activa',
    archived: 'Archivada',
  },
  en: {
    fileName: (today) => `ybank-data-${today}.xlsx`,
    accountsSheet: 'Accounts',
    movementsSheet: 'Movements',
    accountHeaders: [
      'Name', 'Type', 'Bank', 'Currency', 'Last 4 digits', 'Current balance', 'Credit limit',
      'Cutoff day', 'Payoff day', 'Status',
    ],
    movementHeaders: [
      'Date', 'Account', 'Type', 'Amount', 'Currency', 'Description', 'Category', 'Destination account', 'Amount received',
    ],
    accountTypes: {
      savings: 'Savings', checking: 'Checking', credit_card: 'Credit Card', investment: 'Investment', cash: 'Cash',
    },
    movementTypes: { income: 'Income', expense: 'Expense', transfer: 'Transfer', payment: 'Card payment' },
    adjustment: 'Balance adjustment',
    active: 'Active',
    archived: 'Archived',
  },
};

export function exportFileName(locale: Locale, today: string): string {
  return (COPY[locale] ?? COPY.es).fileName(today);
}

/**
 * A cell value for an amount Postgres sent: a number so Excel can sum it. This only changes how the
 * value is written; nothing is calculated (a card's balance is its debt, as stored).
 */
function amountCell(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function dateCell(isoDate: string): Date | string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : isoDate;
}

type ExportRow = import('exceljs').Row;

function styleHeader(row: ExportRow) {
  row.font = { bold: true, size: 11, color: { argb: 'FF0E0E10' } };
  row.height = 22;
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F3EF' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFD6D4CD' } } };
  });
}

/** Everything the person has: one sheet of accounts and one of movements, oldest first. */
export async function buildExportWorkbookBuffer(options: BuildExportOptions): Promise<ArrayBuffer> {
  const excelModule = await import('exceljs');
  const ExcelJS = excelModule.default ?? excelModule;
  const copy = COPY[options.locale] ?? COPY.es;
  const accountsById = new Map(options.accounts.map((a) => [a.id, a]));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'YBank';
  workbook.created = new Date();

  const accountsSheet = workbook.addWorksheet(copy.accountsSheet, { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeader(accountsSheet.addRow(copy.accountHeaders));
  [26, 20, 24, 10, 18, 16, 18, 13, 13, 12].forEach((w, i) => {
    accountsSheet.getColumn(i + 1).width = w;
  });
  for (const a of options.accounts) {
    const row = accountsSheet.addRow([
      a.name,
      copy.accountTypes[a.type] ?? a.type,
      a.type === 'cash' ? '' : (a.institution_id ? (options.bankNames.get(a.institution_id) ?? '') : ''),
      a.currency,
      a.last_4_digits ?? '',
      amountCell(a.current_balance),
      amountCell(a.credit_limit),
      a.cutoff_day ?? '',
      a.payoff_day ?? '',
      a.is_active === false ? copy.archived : copy.active,
    ]);
    row.getCell(5).numFmt = '@';
    row.getCell(6).numFmt = '#,##0.00';
    row.getCell(7).numFmt = '#,##0.00';
  }

  const movementsSheet = workbook.addWorksheet(copy.movementsSheet, { views: [{ state: 'frozen', ySplit: 1 }] });
  styleHeader(movementsSheet.addRow(copy.movementHeaders));
  [12, 26, 18, 15, 9, 36, 24, 26, 16].forEach((w, i) => {
    movementsSheet.getColumn(i + 1).width = w;
  });
  for (const m of options.movements) {
    const account = accountsById.get(m.account_id);
    const destination = m.transfer_to_account_id ? accountsById.get(m.transfer_to_account_id) : undefined;
    const isTransfer = m.type === 'transfer' || m.type === 'payment';
    const row = movementsSheet.addRow([
      dateCell(m.date),
      account?.name ?? '',
      m.is_balance_adjustment ? copy.adjustment : (copy.movementTypes[m.type] ?? m.type),
      amountCell(m.amount),
      account?.currency ?? '',
      m.description ?? '',
      m.category_id ? (options.categoryNames.get(m.category_id) ?? '') : '',
      destination?.name ?? '',
      isTransfer && destination ? amountCell(m.target_amount ?? m.amount) : null,
    ]);
    row.getCell(1).numFmt = 'dd/mm/yyyy';
    row.getCell(4).numFmt = '#,##0.00';
    row.getCell(9).numFmt = '#,##0.00';
  }

  return toArrayBuffer(await workbook.xlsx.writeBuffer());
}
