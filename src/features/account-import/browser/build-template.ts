import type { Locale } from '@/shared/i18n/locales';
import { normalizeLookupKey } from '../core/parse-rows';

export interface TemplateInstitution {
  name: string;
}

export interface BuildTemplateOptions {
  institutions: TemplateInstitution[];
  locale: Locale;
}

interface LocaleTemplateCopy {
  fileName: string;
  sheets: {
    accounts: string;
    guide: string;
    lists: string;
  };
  headers: string[];
  listHeaders: [string, string, string];
  types: string[];
  currencies: string[];
  examples: (string | number)[][];
  guideTitle: string;
  guideIntro: string;
  guideHeaders: [string, string, string, string];
  guideRows: [string, string, string, string][];
}

const COPY: Record<Locale, LocaleTemplateCopy> = {
  es: {
    fileName: 'plantilla-cuentas-ybank.xlsx',
    sheets: {
      accounts: 'Cuentas',
      guide: 'Cómo llenarla',
      lists: 'Listas',
    },
    headers: [
      'Nombre',
      'Tipo',
      'Banco',
      'Moneda',
      'Últimos 4 dígitos',
      'Saldo actual',
      'Límite de crédito',
      'Disponible',
      'Día de corte',
      'Día de pago',
      'Tarjeta de débito',
    ],
    listHeaders: ['Tipo', 'Banco', 'Moneda'],
    types: ['Ahorro', 'Corriente', 'Tarjeta de crédito', 'Inversión', 'Efectivo'],
    currencies: ['DOP', 'USD'],
    examples: [
      ['Ejemplo Nómina', 'Ahorro', '', 'DOP', '4821', 48250, '', '', '', '', '7777'],
      ['Ejemplo Visa', 'Tarjeta de crédito', '', 'DOP', '9012', '', 120000, 101000, 15, 28, ''],
      ['Ejemplo Efectivo', 'Efectivo', '', 'DOP', '', 3800, '', '', '', '', ''],
    ],
    guideTitle: 'Cómo llenar la plantilla de YBank',
    guideIntro:
      'Llena una fila por cuenta en la pestaña Cuentas (máximo 100 filas). Puedes editar o borrar las 3 filas de ejemplo en gris antes de subirla.',
    guideHeaders: ['Columna', 'Obligatoria', 'Formato', 'Notas'],
    guideRows: [
      ['Nombre', 'Sí', 'Texto', 'Nombre corto para identificar la cuenta (ej. Nómina Popular).'],
      ['Tipo', 'Sí', 'Lista desplegable', 'Elige Ahorro, Corriente, Tarjeta de crédito, Inversión o Efectivo.'],
      ['Banco', 'Sí, salvo Efectivo', 'Lista desplegable', 'Usa los bancos disponibles en YBank. Déjalo vacío en Efectivo.'],
      ['Moneda', 'Sí', 'Lista desplegable', 'DOP o USD.'],
      ['Últimos 4 dígitos', 'No', '4 números', 'Dígitos de la cuenta o de la tarjeta de crédito (opcional en ahorro).'],
      ['Saldo actual', 'Sí, salvo crédito', 'Número', 'Quedará como saldo inicial sin crear movimientos.'],
      ['Límite de crédito', 'Sí en crédito', 'Número', 'Solo para Tarjeta de crédito.'],
      ['Disponible', 'Sí en crédito', 'Número', 'Solo para Tarjeta de crédito. La deuda inicial se calcula en la base de datos.'],
      ['Día de corte', 'No', 'Número 1-31', 'Solo para Tarjeta de crédito.'],
      ['Día de pago', 'No', 'Número 1-31', 'Solo para Tarjeta de crédito.'],
      ['Tarjeta de débito', 'No', '4 números', 'Solo en Ahorro o Corriente; sin fecha de vencimiento.'],
    ],
  },
  en: {
    fileName: 'ybank-accounts-template.xlsx',
    sheets: {
      accounts: 'Accounts',
      guide: 'How to fill',
      lists: 'Lists',
    },
    headers: [
      'Name',
      'Type',
      'Bank',
      'Currency',
      'Last 4 digits',
      'Current balance',
      'Credit limit',
      'Available',
      'Cutoff day',
      'Payoff day',
      'Debit card',
    ],
    listHeaders: ['Type', 'Bank', 'Currency'],
    types: ['Savings', 'Checking', 'Credit Card', 'Investment', 'Cash'],
    currencies: ['DOP', 'USD'],
    examples: [
      ['Example Payroll', 'Savings', '', 'DOP', '4821', 48250, '', '', '', '', '7777'],
      ['Example Visa', 'Credit Card', '', 'DOP', '9012', '', 120000, 101000, 15, 28, ''],
      ['Example Cash', 'Cash', '', 'DOP', '', 3800, '', '', '', '', ''],
    ],
    guideTitle: 'How to fill the YBank accounts template',
    guideIntro:
      'Enter one row per account in the Accounts sheet (up to 100 rows). You can overwrite or delete the 3 gray example rows before uploading.',
    guideHeaders: ['Column', 'Required', 'Format', 'Notes'],
    guideRows: [
      ['Name', 'Yes', 'Text', 'Short label for the account (e.g. Payroll Popular).'],
      ['Type', 'Yes', 'Dropdown list', 'Choose Savings, Checking, Credit Card, Investment, or Cash.'],
      ['Bank', 'Yes except Cash', 'Dropdown list', 'Pick a bank from YBank. Leave empty for Cash.'],
      ['Currency', 'Yes', 'Dropdown list', 'DOP or USD.'],
      ['Last 4 digits', 'No', '4 digits', 'Account or credit card digits.'],
      ['Current balance', 'Yes except credit', 'Number', 'Saved as opening balance without creating transactions.'],
      ['Credit limit', 'Yes for credit', 'Number', 'Credit card only.'],
      ['Available', 'Yes for credit', 'Number', 'Credit card only. Starting debt is computed in Postgres.'],
      ['Cutoff day', 'No', 'Number 1-31', 'Credit card only.'],
      ['Payoff day', 'No', 'Number 1-31', 'Credit card only.'],
      ['Debit card', 'No', '4 digits', 'Savings or Checking only; digits only, no expiry date.'],
    ],
  },
};

export function extractTemplateBankNames(
  institutions: TemplateInstitution[],
  locale: Locale,
): string[] {
  const seen = new Set<string>();
  const names: string[] = [];

  for (const inst of institutions) {
    const trimmed = inst.name.trim();
    if (!trimmed) continue;
    const norm = normalizeLookupKey(trimmed);
    if (norm === 'efectivo / cartera' || norm === 'efectivo') continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    names.push(trimmed);
  }

  return names.sort((a, b) => a.localeCompare(b, locale));
}

function quoteSheetName(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/**
 * Generates the accounts .xlsx template strictly on demand via dynamic import of ExcelJS,
 * embedding live bank dropdown lists from `institutions`.
 */
export async function buildAccountsTemplateBuffer({
  institutions,
  locale,
}: BuildTemplateOptions): Promise<ArrayBuffer> {
  const excelModule = await import('exceljs');
  const ExcelJS = excelModule.default ?? excelModule;
  const copy = COPY[locale] ?? COPY.es;
  const banks = extractTemplateBankNames(institutions, locale);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'YBank';
  workbook.created = new Date();

  const accountsSheet = workbook.addWorksheet(copy.sheets.accounts, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const guideSheet = workbook.addWorksheet(copy.sheets.guide);
  const listsSheet = workbook.addWorksheet(copy.sheets.lists, {
    state: 'hidden',
  });

  // 1. Populate hidden dropdown reference lists
  listsSheet.addRow(copy.listHeaders);
  const maxListRows = Math.max(copy.types.length, banks.length, copy.currencies.length);
  for (let i = 0; i < maxListRows; i += 1) {
    listsSheet.addRow([
      copy.types[i] ?? '',
      banks[i] ?? '',
      copy.currencies[i] ?? '',
    ]);
  }

  // 2. Accounts sheet headers & widths
  const headerRow = accountsSheet.addRow(copy.headers);
  headerRow.font = { bold: true, size: 11, color: { argb: 'FF0E0E10' } };
  headerRow.height = 24;
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF4F3EF' },
    };
    cell.alignment = { vertical: 'middle' };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFD6D4CD' } },
    };
  });

  const colWidths = [24, 20, 24, 11, 18, 15, 18, 15, 13, 13, 18];
  accountsSheet.columns.forEach((col, idx) => {
    col.width = colWidths[idx] ?? 16;
  });

  // 3. Gray italic example rows (pick the first live bank so the example matches the dropdown)
  const exampleBank = banks[0] ?? '';
  copy.examples.forEach((rawExample, idx) => {
    const rowValues = [...rawExample];
    if (idx < 2 && exampleBank) {
      rowValues[2] = exampleBank;
    }
    const row = accountsSheet.addRow(rowValues);
    row.font = { italic: true, size: 11, color: { argb: 'FF5C5B57' } };
  });

  // 4. Text format (@) on 4-digit columns + dropdown data validations for rows 2..101
  const listsRef = quoteSheetName(copy.sheets.lists);
  const typesFormula = `=${listsRef}!$A$2:$A$${copy.types.length + 1}`;
  const banksFormula =
    banks.length > 0 ? `=${listsRef}!$B$2:$B$${banks.length + 1}` : null;
  const currenciesFormula = `=${listsRef}!$C$2:$C$${copy.currencies.length + 1}`;

  for (let rowNum = 2; rowNum <= 101; rowNum += 1) {
    accountsSheet.getCell(rowNum, 5).numFmt = '@';
    accountsSheet.getCell(rowNum, 11).numFmt = '@';

    accountsSheet.getCell(rowNum, 2).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [typesFormula],
    };
    if (banksFormula) {
      accountsSheet.getCell(rowNum, 3).dataValidation = {
        type: 'list',
        allowBlank: true,
        errorStyle: 'warning',
        formulae: [banksFormula],
      };
    }
    accountsSheet.getCell(rowNum, 4).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [currenciesFormula],
    };
  }

  // 5. Guide sheet ("Cómo llenarla")
  const titleRow = guideSheet.addRow([copy.guideTitle]);
  titleRow.font = { bold: true, size: 14, color: { argb: 'FF0E0E10' } };
  guideSheet.addRow([copy.guideIntro]);
  guideSheet.addRow([]);
  const guideHeaderRow = guideSheet.addRow(copy.guideHeaders);
  guideHeaderRow.font = { bold: true, color: { argb: 'FF0E0E10' } };
  guideHeaderRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF4F3EF' },
    };
  });
  copy.guideRows.forEach((r) => {
    guideSheet.addRow(r);
  });
  guideSheet.columns = [
    { width: 22 },
    { width: 18 },
    { width: 18 },
    { width: 64 },
  ];

  const output: unknown = await workbook.xlsx.writeBuffer();
  if (output instanceof ArrayBuffer) return output;
  const uint8 = output instanceof Uint8Array ? output : new Uint8Array(output as ArrayBufferLike);
  const copyBuffer = new ArrayBuffer(uint8.byteLength);
  new Uint8Array(copyBuffer).set(uint8);
  return copyBuffer;
}

export function templateFileName(locale: Locale): string {
  return (COPY[locale] ?? COPY.es).fileName;
}

export async function downloadAccountsTemplate(options: BuildTemplateOptions): Promise<string> {
  const buffer = await buildAccountsTemplateBuffer(options);
  const fileName = templateFileName(options.locale);
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}
