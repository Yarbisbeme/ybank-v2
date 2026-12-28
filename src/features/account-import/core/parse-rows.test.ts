import { describe, expect, it } from 'vitest';
import {
  extractAccountImportRows,
  extractWorkbookImport,
  formatPreviewMoney,
  normalizeAccountType,
  normalizeMovementType,
  stripYbankPrefix,
} from './parse-rows';
import { AccountImportParseError } from './types';

const HEADERS_ES = [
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
];

describe('normalizeAccountType', () => {
  it('maps Spanish and English labels cleanly', () => {
    expect(normalizeAccountType('Ahorro')).toBe('savings');
    expect(normalizeAccountType('Corriente')).toBe('checking');
    expect(normalizeAccountType('Tarjeta de crédito')).toBe('credit_card');
    expect(normalizeAccountType('Inversión')).toBe('investment');
    expect(normalizeAccountType('Efectivo')).toBe('cash');
    expect(normalizeAccountType('Credit Card')).toBe('credit_card');
  });

  it('passes unrecognized labels verbatim so Postgres flags them', () => {
    expect(normalizeAccountType('Cripto')).toBe('Cripto');
    expect(normalizeAccountType(null)).toBeNull();
  });
});

describe('extractAccountImportRows', () => {
  it('extracts rows from Cuentas sheet preserving 1-based Excel row numbers and blanks', () => {
    const rows = extractAccountImportRows([
      {
        name: 'Cómo llenarla',
        rows: [['Columna', 'Descripción']],
      },
      {
        name: 'Cuentas',
        rows: [
          HEADERS_ES,
          ['Nómina Popular', 'Ahorro', 'Banco Popular', 'DOP', '4821', 48250, '', '', '', '', '7777'],
          ['', '', '', '', '', '', '', '', '', '', ''],
          ['Visa BHD', 'Tarjeta de crédito', 'Banco BHD', 'DOP', '9012', '', '120000', '101000', 15, 28, ''],
          ['Efectivo', 'Efectivo', '', 'DOP', '', 3800],
        ],
      },
    ]);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      row: 2,
      name: 'Nómina Popular',
      type: 'savings',
      institution: 'Banco Popular',
      currency: 'DOP',
      last4: '4821',
      balance: '48250',
      credit_limit: null,
      available: null,
      cutoff_day: null,
      payoff_day: null,
      debit_last4: '7777',
    });
    expect(rows[1]).toEqual({
      row: 4,
      name: 'Visa BHD',
      type: 'credit_card',
      institution: 'Banco BHD',
      currency: 'DOP',
      last4: '9012',
      balance: null,
      credit_limit: '120000',
      available: '101000',
      cutoff_day: '15',
      payoff_day: '28',
      debit_last4: null,
    });
    expect(rows[2].row).toBe(5);
    expect(rows[2].type).toBe('cash');
    expect(rows[2].institution).toBeNull();
  });

  it('throws missing_headers when expected columns are absent', () => {
    expect(() =>
      extractAccountImportRows([{ name: 'Cuentas', rows: [['Otra', 'Cosa'], ['A', 'B']] }]),
    ).toThrowError(AccountImportParseError);

    try {
      extractAccountImportRows([{ name: 'Cuentas', rows: [['Otra', 'Cosa']] }]);
    } catch (err) {
      expect((err as AccountImportParseError).code).toBe('missing_headers');
    }
  });

  it('throws empty_rows when only the header row exists', () => {
    try {
      extractAccountImportRows([{ name: 'Cuentas', rows: [HEADERS_ES] }]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AccountImportParseError);
      expect((err as AccountImportParseError).code).toBe('empty_rows');
    }
  });

  it('throws too_many_rows when more than 100 data rows are present', () => {
    const data = Array.from({ length: 101 }, (_, i) => [
      `Cuenta ${i + 1}`,
      'Ahorro',
      'Banco Popular',
      'DOP',
      '',
      100,
    ]);
    try {
      extractAccountImportRows([{ name: 'Cuentas', rows: [HEADERS_ES, ...data] }]);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AccountImportParseError);
      expect((err as AccountImportParseError).code).toBe('too_many_rows');
    }
  });
});

describe('formatPreviewMoney & stripYbankPrefix', () => {
  it('formats valid numbers with currency first and preserves malformed values verbatim', () => {
    expect(formatPreviewMoney('48250', 'DOP')).toBe('DOP 48,250.00');
    expect(formatPreviewMoney('1240.5', 'usd')).toBe('USD 1,240.50');
    expect(formatPreviewMoney('mucho', 'DOP')).toBe('DOP mucho');
    expect(formatPreviewMoney(null, 'DOP')).toBeNull();
  });

  it('strips ybank. prefix cleanly', () => {
    expect(stripYbankPrefix('ybank.import_bank_unknown')).toBe('import_bank_unknown');
    expect(stripYbankPrefix('name_required')).toBe('name_required');
  });
});

const MOVEMENT_HEADERS_ES = ['Cuenta', 'Fecha', 'Tipo', 'Monto', 'Descripción', 'Categoría'];

describe('normalizeMovementType', () => {
  it('maps Gasto / Ingreso in either language and leaves anything else for the database to report', () => {
    expect(normalizeMovementType('Gasto')).toBe('expense');
    expect(normalizeMovementType(' ingreso ')).toBe('income');
    expect(normalizeMovementType('Expense')).toBe('expense');
    expect(normalizeMovementType('Transferencia')).toBe('Transferencia');
    expect(normalizeMovementType(null)).toBeNull();
  });
});

describe('extractWorkbookImport', () => {
  it('reads both sheets, keeps the Excel row numbers and makes dates and amounts readable', () => {
    const result = extractWorkbookImport([
      { name: 'Cuentas', rows: [HEADERS_ES, ['Nómina', 'Ahorro', 'Banco Popular', 'DOP', '', 1000, '', '', '', '', '']] },
      {
        name: 'Movimientos',
        rows: [
          MOVEMENT_HEADERS_ES,
          ['Nómina', 46021, 'Gasto', 1350.75, 'Colmado', 'Supermercado'],
          ['', '', '', '', '', ''],
          ['Nómina', '05/12/2026', 'Ingreso', '25,000.00', 'Salario', ''],
          ['Vieja', 'ayer', 'Gasto', 'mil', '', ''],
        ],
      },
    ]);
    expect(result.accounts).toHaveLength(1);
    expect(result.movements).toEqual([
      { row: 2, account: 'Nómina', date: '2025-12-30', type: 'expense', amount: '1350.75', description: 'Colmado', category: 'Supermercado' },
      { row: 4, account: 'Nómina', date: '2026-12-05', type: 'income', amount: '25000.00', description: 'Salario', category: null },
      { row: 5, account: 'Vieja', date: 'ayer', type: 'expense', amount: 'mil', description: null, category: null },
    ]);
  });

  it('accepts a file with only movements (for accounts already in YBank)', () => {
    const result = extractWorkbookImport([
      { name: 'Cuentas', rows: [HEADERS_ES] },
      { name: 'Movimientos', rows: [MOVEMENT_HEADERS_ES, ['Vieja', '2026-12-01', 'Gasto', -50, '', '']] },
    ]);
    expect(result.accounts).toEqual([]);
    expect(result.movements[0]).toMatchObject({ account: 'Vieja', date: '2026-12-01', amount: '-50.00' });
  });

  it('refuses a file where both sheets are empty', () => {
    expect(() =>
      extractWorkbookImport([
        { name: 'Cuentas', rows: [HEADERS_ES] },
        { name: 'Movimientos', rows: [MOVEMENT_HEADERS_ES] },
      ]),
    ).toThrow(new AccountImportParseError('empty_rows'));
  });

  it('asks for the columns a Movimientos sheet needs', () => {
    expect(() =>
      extractWorkbookImport([{ name: 'Movimientos', rows: [['Cuenta', 'Tipo']] }]),
    ).toThrow(new AccountImportParseError('missing_headers'));
  });

  it('stops at 2000 movements', () => {
    const rows: unknown[][] = [MOVEMENT_HEADERS_ES];
    for (let i = 0; i < 2001; i += 1) rows.push(['Vieja', '2026-12-01', 'Gasto', 1, '', '']);
    expect(() => extractWorkbookImport([{ name: 'Movimientos', rows }])).toThrow(
      new AccountImportParseError('too_many_movements'),
    );
  });
});
