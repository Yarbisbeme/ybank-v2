import { describe, expect, it } from 'vitest';
import { readSpreadsheetBuffer } from '@/features/statements/browser/read-spreadsheet';
import { buildExportWorkbookBuffer, exportFileName } from './build-export';

describe('buildExportWorkbookBuffer', () => {
  it('writes every account and every movement with names instead of ids, amounts as numbers', async () => {
    const buffer = await buildExportWorkbookBuffer({
      locale: 'es',
      today: '2026-12-28',
      bankNames: new Map([['bank-1', 'Banco Popular']]),
      categoryNames: new Map([['cat-1', 'Supermercado']]),
      accounts: [
        {
          id: 'a1', name: 'Nómina', type: 'savings', currency: 'DOP', institution_id: 'bank-1', last_4_digits: '0123',
          current_balance: '10000.50', credit_limit: null, cutoff_day: null, payoff_day: null, is_active: true,
        },
        {
          id: 'a2', name: 'Vieja', type: 'cash', currency: 'USD', institution_id: 'bank-cash', last_4_digits: null,
          current_balance: 40, credit_limit: null, cutoff_day: null, payoff_day: null, is_active: false,
        },
      ],
      movements: [
        {
          date: '2026-12-01', type: 'expense', amount: '1350.75', target_amount: null, description: 'Colmado',
          account_id: 'a1', transfer_to_account_id: null, category_id: 'cat-1', is_balance_adjustment: false,
        },
        {
          date: '2026-12-02', type: 'income', amount: '20', target_amount: null, description: 'Ajuste de saldo',
          account_id: 'a1', transfer_to_account_id: null, category_id: null, is_balance_adjustment: true,
        },
        {
          date: '2026-12-03', type: 'transfer', amount: '100', target_amount: '1.65', description: '',
          account_id: 'a1', transfer_to_account_id: 'a2', category_id: null, is_balance_adjustment: false,
        },
      ],
    });

    const parsed = await readSpreadsheetBuffer('export.xlsx', buffer);
    expect(parsed.sheets.map((s) => s.name)).toEqual(['Cuentas', 'Movimientos']);
    const [cuentas, movimientos] = parsed.sheets;
    expect(cuentas.rows[1]).toEqual(['Nómina', 'Ahorro', 'Banco Popular', 'DOP', '0123', 10000.5, '', '', '', 'Activa']);
    expect(cuentas.rows[2]).toEqual(['Vieja', 'Efectivo', '', 'USD', '', 40, '', '', '', 'Archivada']);
    expect(movimientos.rows[1]).toEqual([46357, 'Nómina', 'Gasto', 1350.75, 'DOP', 'Colmado', 'Supermercado', '', '']);
    expect(movimientos.rows[2][2]).toBe('Ajuste de saldo');
    expect(movimientos.rows[3]).toEqual([46359, 'Nómina', 'Transferencia', 100, 'DOP', '', '', 'Vieja', 1.65]);
  });

  it('names the file by language and day', () => {
    expect(exportFileName('es', '2026-12-28')).toBe('ybank-datos-2026-12-28.xlsx');
    expect(exportFileName('en', '2026-12-28')).toBe('ybank-data-2026-12-28.xlsx');
  });
});
