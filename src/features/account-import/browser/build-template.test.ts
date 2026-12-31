import { describe, expect, it } from 'vitest';
import { readSpreadsheetBuffer } from '@/features/statements/browser/read-spreadsheet';
import { extractAccountImportRows, extractWorkbookImport } from '../core/parse-rows';
import { buildAccountsTemplateBuffer, extractTemplateBankNames } from './build-template';

describe('extractTemplateBankNames', () => {
  it('excludes Efectivo / Cartera, deduplicates, and sorts banks', () => {
    const names = extractTemplateBankNames(
      [
        { name: 'Scotiabank' },
        { name: 'Efectivo / Cartera' },
        { name: 'Banco Popular' },
        { name: 'banco popular' },
        { name: 'Banco BHD' },
      ],
      'es',
    );
    expect(names).toEqual(['Banco BHD', 'Banco Popular', 'Scotiabank']);
  });
});

describe('buildAccountsTemplateBuffer', () => {
  it('generates a valid .xlsx with Cuentas, Movimientos, Cómo llenarla, hidden Listas, dropdowns, and round-trips via SheetJS', async () => {
    const buffer = await buildAccountsTemplateBuffer({
      institutions: [
        { name: 'Banco Popular' },
        { name: 'Banco BHD' },
        { name: 'Efectivo / Cartera' },
      ],
      locale: 'es',
      accountNames: ['Vieja', 'Efectivo', 'vieja'],
      categoryNames: ['Supermercado', 'Salario'],
    });

    const parsed = await readSpreadsheetBuffer('plantilla-cuentas-ybank.xlsx', buffer);
    expect(parsed.sheets.map((s) => s.name)).toEqual(['Cuentas', 'Movimientos', 'Cómo llenarla', 'Listas']);

    const listsSheet = parsed.sheets.find((s) => s.name === 'Listas');
    expect(listsSheet?.rows.map((r) => r[1]).filter(Boolean)).toEqual([
      'Banco',
      'Banco BHD',
      'Banco Popular',
    ]);

    const extracted = extractAccountImportRows(parsed.sheets);
    expect(extracted).toHaveLength(3);
    expect(extracted[0]).toMatchObject({
      row: 2,
      type: 'savings',
      institution: 'Banco BHD',
      currency: 'DOP',
      last4: '4821',
      debit_last4: '7777',
    });
    expect(extracted[1]).toMatchObject({
      row: 3,
      type: 'credit_card',
      credit_limit: '120000',
      available: '101000',
      cutoff_day: '15',
      payoff_day: '28',
    });
    expect(extracted[2]).toMatchObject({
      row: 4,
      type: 'cash',
      institution: null,
      balance: '3800',
    });

    // Verify ExcelJS data validations and @ text number format on digit columns
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const cuentas = wb.getWorksheet('Cuentas');
    const listas = wb.getWorksheet('Listas');
    expect(listas?.state).toBe('hidden');
    expect(cuentas?.getCell('E2').numFmt).toBe('@');
    expect(cuentas?.getCell('K2').numFmt).toBe('@');
    expect(cuentas?.getCell('B2').dataValidation?.formulae?.[0]).toBe("='Listas'!$A$2:$A$6");
    expect(cuentas?.getCell('C2').dataValidation?.formulae?.[0]).toBe("='Listas'!$B$2:$B$3");
    expect(cuentas?.getCell('D2').dataValidation?.formulae?.[0]).toBe("='Listas'!$C$2:$C$3");

    // Movimientos: type, account and category lists from YBank; the account list warns, not stops.
    const movimientos = wb.getWorksheet('Movimientos');
    expect(movimientos?.getCell('C2').dataValidation?.formulae?.[0]).toBe("='Listas'!$D$2:$D$3");
    expect(movimientos?.getCell('A2').dataValidation?.formulae?.[0]).toBe("='Listas'!$E$2:$E$3");
    expect(movimientos?.getCell('A2').dataValidation?.errorStyle).toBe('warning');
    expect(movimientos?.getCell('F2').dataValidation?.formulae?.[0]).toBe("='Listas'!$F$2:$F$3");
    expect(listsSheet?.rows.map((r) => r[4]).filter(Boolean)).toEqual(['Cuenta', 'Efectivo', 'Vieja']);

    // The untouched template imports as one coherent file: its example movements are of its example account.
    const workbookInput = extractWorkbookImport(parsed.sheets);
    expect(workbookInput.accounts).toHaveLength(3);
    expect(workbookInput.movements).toEqual([
      expect.objectContaining({ row: 2, account: 'Ejemplo Nómina', type: 'income', amount: '48250.00' }),
      expect.objectContaining({ row: 3, account: 'Ejemplo Nómina', type: 'expense', amount: '1350.75' }),
    ]);
    expect(workbookInput.movements[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }, 15_000);
});
