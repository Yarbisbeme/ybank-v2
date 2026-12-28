import type { Locale } from '@/shared/i18n/locales';
import { normalizeLookupKey } from '../core/parse-rows';
import { saveXlsxBuffer, toArrayBuffer } from './save-xlsx';

export interface TemplateInstitution {
  name: string;
}

export interface BuildTemplateOptions {
  institutions: TemplateInstitution[];
  locale: Locale;
  /** Names of the person's active accounts: the Movimientos sheet offers them in its list. */
  accountNames?: string[];
  /** Category names, as YBank shows them, for the Movimientos sheet's list. */
  categoryNames?: string[];
}

interface LocaleTemplateCopy {
  fileName: string;
  sheets: {
    accounts: string;
    movements: string;
    guide: string;
    lists: string;
  };
  headers: string[];
  movementHeaders: string[];
  movementTypes: [string, string];
  movementExamples: (string | number | Date)[][];
  listHeaders: [string, string, string, string, string, string];
  types: string[];
  currencies: string[];
  examples: (string | number)[][];
  guideTitle: string;
  guideIntro: string;
  guideHeaders: [string, string, string, string];
  guideRows: [string, string, string, string][];
  movementGuideTitle: string;
  movementGuideIntro: string;
  movementGuideRows: [string, string, string, string][];
}

/** A recent past day for the gray examples, so a forgotten example never reads as a future date. */
function exampleDate(daysAgo: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo));
}

/** First 2000 movement rows get the lists; the rest can still be typed (the DB checks it all). */
const MOVEMENT_TEMPLATE_ROWS = 2001;

const COPY: Record<Locale, LocaleTemplateCopy> = {
  es: {
    fileName: 'plantilla-cuentas-ybank.xlsx',
    sheets: {
      accounts: 'Cuentas',
      movements: 'Movimientos',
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
    movementHeaders: ['Cuenta', 'Fecha', 'Tipo', 'Monto', 'Descripción', 'Categoría'],
    movementTypes: ['Gasto', 'Ingreso'],
    movementExamples: [
      ['Ejemplo Nómina', exampleDate(12), 'Ingreso', 48250, 'Ejemplo salario', ''],
      ['Ejemplo Nómina', exampleDate(4), 'Gasto', 1350.75, 'Ejemplo supermercado', ''],
    ],
    listHeaders: ['Tipo', 'Banco', 'Moneda', 'Tipo de movimiento', 'Cuenta', 'Categoría'],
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
    movementGuideTitle: 'Pestaña Movimientos (opcional)',
    movementGuideIntro:
      'Una fila por ingreso o gasto (máximo 2000). La cuenta puede ser una de la pestaña Cuentas o una que ya tienes en YBank. Si una cuenta es nueva, su Saldo actual ya incluye estos movimientos: el saldo queda igual. Si ya la tienes, lo que tenga fecha hasta el día en que fijaste su saldo tampoco lo cambia; lo posterior sí. Lo que ya está en YBank no se repite. Borra las 2 filas de ejemplo en gris antes de subirla.',
    movementGuideRows: [
      ['Cuenta', 'Sí', 'Lista o texto', 'El nombre de la cuenta, igual que en Cuentas o en YBank.'],
      ['Fecha', 'Sí', 'Fecha (dd/mm/aaaa)', 'No puede ser posterior a hoy.'],
      ['Tipo', 'Sí', 'Lista desplegable', 'Gasto o Ingreso. Las transferencias entre tus cuentas se registran en la app.'],
      ['Monto', 'Sí', 'Número mayor que 0', 'Sin signo: el Tipo dice si sale o entra. En la moneda de la cuenta.'],
      ['Descripción', 'No', 'Texto', 'Lo que verás en la lista de movimientos.'],
      ['Categoría', 'No', 'Lista desplegable', 'Una categoría de YBank del mismo tipo (gasto o ingreso).'],
    ],
  },
  en: {
    fileName: 'ybank-accounts-template.xlsx',
    sheets: {
      accounts: 'Accounts',
      movements: 'Movements',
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
    movementHeaders: ['Account', 'Date', 'Type', 'Amount', 'Description', 'Category'],
    movementTypes: ['Expense', 'Income'],
    movementExamples: [
      ['Example Payroll', exampleDate(12), 'Income', 48250, 'Example salary', ''],
      ['Example Payroll', exampleDate(4), 'Expense', 1350.75, 'Example groceries', ''],
    ],
    listHeaders: ['Type', 'Bank', 'Currency', 'Movement type', 'Account', 'Category'],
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
    movementGuideTitle: 'Movements sheet (optional)',
    movementGuideIntro:
      'One row per income or expense (up to 2000). The account can be one in the Accounts sheet or one you already have in YBank. For a new account, its Current balance already includes these movements, so the balance stays the same. For an account you already have, movements dated up to the day you set its balance do not change it either; later ones do. Anything already in YBank is not repeated. Delete the 2 gray example rows before uploading.',
    movementGuideRows: [
      ['Account', 'Yes', 'List or text', 'The account name, as in Accounts or in YBank.'],
      ['Date', 'Yes', 'Date (dd/mm/yyyy)', 'Cannot be later than today.'],
      ['Type', 'Yes', 'Dropdown list', 'Expense or Income. Transfers between your accounts are recorded in the app.'],
      ['Amount', 'Yes', 'Number above 0', 'No sign: the Type says whether it goes out or in. In the account currency.'],
      ['Description', 'No', 'Text', 'What you will see in the movements list.'],
      ['Category', 'No', 'Dropdown list', 'A YBank category of the same type (expense or income).'],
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

function uniqueSorted(names: string[], locale: Locale): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const key = normalizeLookupKey(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.sort((a, b) => a.localeCompare(b, locale));
}

type TemplateRow = import('exceljs').Row;

function styleHeaderRow(row: TemplateRow) {
  row.font = { bold: true, size: 11, color: { argb: 'FF0E0E10' } };
  row.height = 24;
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F3EF' } };
    cell.alignment = { vertical: 'middle' };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFD6D4CD' } } };
  });
}

function styleGuideHeaderRow(row: TemplateRow) {
  row.font = { bold: true, color: { argb: 'FF0E0E10' } };
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F3EF' } };
  });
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
  accountNames = [],
  categoryNames = [],
}: BuildTemplateOptions): Promise<ArrayBuffer> {
  const excelModule = await import('exceljs');
  const ExcelJS = excelModule.default ?? excelModule;
  const copy = COPY[locale] ?? COPY.es;
  const banks = extractTemplateBankNames(institutions, locale);
  const accounts = uniqueSorted(accountNames, locale);
  const categories = uniqueSorted(categoryNames, locale);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'YBank';
  workbook.created = new Date();

  const accountsSheet = workbook.addWorksheet(copy.sheets.accounts, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const movementsSheet = workbook.addWorksheet(copy.sheets.movements, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const guideSheet = workbook.addWorksheet(copy.sheets.guide);
  const listsSheet = workbook.addWorksheet(copy.sheets.lists, {
    state: 'hidden',
  });

  // 1. Populate hidden dropdown reference lists
  listsSheet.addRow(copy.listHeaders);
  const maxListRows = Math.max(
    copy.types.length,
    banks.length,
    copy.currencies.length,
    copy.movementTypes.length,
    accounts.length,
    categories.length,
  );
  for (let i = 0; i < maxListRows; i += 1) {
    listsSheet.addRow([
      copy.types[i] ?? '',
      banks[i] ?? '',
      copy.currencies[i] ?? '',
      copy.movementTypes[i] ?? '',
      accounts[i] ?? '',
      categories[i] ?? '',
    ]);
  }

  // 2. Accounts sheet headers & widths
  styleHeaderRow(accountsSheet.addRow(copy.headers));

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
  styleGuideHeaderRow(guideSheet.addRow(copy.guideHeaders));
  copy.guideRows.forEach((r) => {
    guideSheet.addRow(r);
  });
  guideSheet.columns = [
    { width: 22 },
    { width: 18 },
    { width: 18 },
    { width: 64 },
  ];

  // 6. Movements sheet: optional; its account and category lists come from YBank right now.
  styleHeaderRow(movementsSheet.addRow(copy.movementHeaders));
  [26, 14, 12, 15, 34, 26].forEach((width, idx) => {
    movementsSheet.getColumn(idx + 1).width = width;
  });
  copy.movementExamples.forEach((example) => {
    const row = movementsSheet.addRow(example);
    row.font = { italic: true, size: 11, color: { argb: 'FF5C5B57' } };
  });
  const movementTypesFormula = `=${listsRef}!$D$2:$D$${copy.movementTypes.length + 1}`;
  const accountsFormula = accounts.length > 0 ? `=${listsRef}!$E$2:$E$${accounts.length + 1}` : null;
  const categoriesFormula = categories.length > 0 ? `=${listsRef}!$F$2:$F$${categories.length + 1}` : null;
  for (let rowNum = 2; rowNum <= MOVEMENT_TEMPLATE_ROWS; rowNum += 1) {
    if (accountsFormula) {
      // A warning, not a stop: an account of the Cuentas sheet is not in YBank's list yet.
      movementsSheet.getCell(rowNum, 1).dataValidation = {
        type: 'list',
        allowBlank: true,
        errorStyle: 'warning',
        formulae: [accountsFormula],
      };
    }
    movementsSheet.getCell(rowNum, 2).numFmt = 'dd/mm/yyyy';
    movementsSheet.getCell(rowNum, 3).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [movementTypesFormula],
    };
    movementsSheet.getCell(rowNum, 4).numFmt = '#,##0.00';
    if (categoriesFormula) {
      movementsSheet.getCell(rowNum, 6).dataValidation = {
        type: 'list',
        allowBlank: true,
        errorStyle: 'warning',
        formulae: [categoriesFormula],
      };
    }
  }

  guideSheet.addRow([]);
  const movementTitleRow = guideSheet.addRow([copy.movementGuideTitle]);
  movementTitleRow.font = { bold: true, size: 13, color: { argb: 'FF0E0E10' } };
  const movementIntroRow = guideSheet.addRow([copy.movementGuideIntro]);
  movementIntroRow.alignment = { wrapText: true, vertical: 'top' };
  guideSheet.mergeCells(movementIntroRow.number, 1, movementIntroRow.number, 4);
  movementIntroRow.height = 75;
  guideSheet.addRow([]);
  styleGuideHeaderRow(guideSheet.addRow(copy.guideHeaders));
  copy.movementGuideRows.forEach((r) => {
    guideSheet.addRow(r);
  });

  return toArrayBuffer(await workbook.xlsx.writeBuffer());
}

export function templateFileName(locale: Locale): string {
  return (COPY[locale] ?? COPY.es).fileName;
}

export async function downloadAccountsTemplate(options: BuildTemplateOptions): Promise<string> {
  const buffer = await buildAccountsTemplateBuffer(options);
  const fileName = templateFileName(options.locale);
  saveXlsxBuffer(buffer, fileName);
  return fileName;
}
