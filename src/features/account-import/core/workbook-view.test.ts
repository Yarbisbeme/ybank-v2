import { describe, expect, it } from 'vitest';
import { failingRowCount, movementGroups, workbookSaveCounts } from './workbook-view';
import type { ImportWorkbookRpcResult, WorkbookImportInput } from './types';

const input: WorkbookImportInput = {
  accounts: [
    {
      row: 2, name: 'Nómina', type: 'savings', institution: 'Banco Popular', currency: 'DOP', last4: null,
      balance: '10000', credit_limit: null, available: null, cutoff_day: null, payoff_day: null, debit_last4: null,
    },
  ],
  movements: [
    { row: 2, account: 'nómina', date: '2026-12-01', type: 'income', amount: '25000.00', description: null, category: null },
    { row: 3, account: 'Vieja', date: '2026-11-01', type: 'expense', amount: '50.00', description: null, category: null },
    { row: 4, account: 'vieja ', date: '2026-12-20', type: 'expense', amount: '20.00', description: null, category: null },
    { row: 5, account: 'Vieja', date: '2026-12-21', type: 'expense', amount: '10.00', description: null, category: null },
  ],
};

const result: ImportWorkbookRpcResult = {
  ok: true,
  errors: [],
  accounts: { count: 1, created: [] },
  movements: { count: 4, history: 2, new: 1, exists: 1, created: 0 },
  rows: [
    { row: 2, status: 'history' },
    { row: 3, status: 'history' },
    { row: 4, status: 'new' },
    { row: 5, status: 'exists' },
  ],
  effects: [
    {
      accountId: 'a1', name: 'Vieja', type: 'savings', currency: 'DOP', balanceBefore: '900.00', balanceAfter: '880.00',
      availableBefore: null, availableAfter: null, newCount: 1, historyCount: 1, existsCount: 1,
    },
  ],
};

describe('workbookSaveCounts', () => {
  it('counts what will be saved: history and new movements, never those already in YBank', () => {
    expect(workbookSaveCounts(input, result)).toEqual({ accounts: 1, movements: 3, exists: 1, nothingToSave: false });
  });

  it('says there is nothing to save when every movement is already in YBank', () => {
    const onlyExisting: ImportWorkbookRpcResult = {
      ...result,
      movements: { count: 1, history: 0, new: 0, exists: 1, created: 0 },
    };
    expect(workbookSaveCounts({ accounts: [], movements: [input.movements[3]] }, onlyExisting).nothingToSave).toBe(true);
  });
});

describe('movementGroups', () => {
  it('groups movements by account name as the database matches it (case and spaces aside)', () => {
    const groups = movementGroups(input, result);
    expect(groups.map((g) => [g.name, g.count, g.history, g.new, g.exists])).toEqual([
      ['Nómina', 1, 1, 0, 0],
      ['Vieja', 3, 1, 1, 1],
    ]);
  });

  it('links a new account to its Cuentas row and an existing one to its balance change', () => {
    const [nomina, vieja] = movementGroups(input, result);
    expect(nomina.fileAccount?.balance).toBe('10000');
    expect(nomina.effect).toBeNull();
    expect(vieja.fileAccount).toBeNull();
    expect(vieja.effect?.balanceAfter).toBe('880.00');
  });
});

describe('failingRowCount', () => {
  it('counts each failing row once, telling the two sheets apart', () => {
    expect(
      failingRowCount([
        { sheet: 'accounts', row: 2 },
        { sheet: 'accounts', row: 2 },
        { sheet: 'movements', row: 2 },
      ]),
    ).toBe(2);
  });
});
