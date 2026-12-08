import { describe, expect, it } from 'vitest';
import { resolveMovePresentation, type MoveRowData } from './move-row';

describe('resolveMovePresentation', () => {
  it('expense: ink tone, negative sign, local date and item count as data, not words (U2)', () => {
    const tx: MoveRowData = {
      id: 'tx-1',
      type: 'expense',
      description: 'Compra supermercado',
      date: '2026-11-25T14:30:00Z',
      amount: 2450,
      account_id: 'acc-1',
      category: { name: 'Alimentación' },
      account: { name: 'Ahorro Popular', currency: 'DOP' },
      items: [
        { id: 'i1', name: 'Leche', unit_price: 120 },
        { id: 'i2', name: 'Pan', unit_price: 85 },
      ],
    };

    const result = resolveMovePresentation(tx, 'acc-1');
    expect(result.displayType).toBe('expense');
    expect(result.tone).toBe('expense');
    expect(result.sign).toBe('negative');
    expect(result.displayAmount).toBe(2450);
    expect(result.itemCount).toBe(2);
    expect(result.subtitle).toEqual({ key: 'category', name: 'Alimentación' });
    expect(result.isoDate).toBe('2026-11-25');
  });

  it('handles incoming vs outgoing transfers by activeAccountId', () => {
    const transfer: MoveRowData = {
      id: 'tx-2',
      type: 'transfer',
      description: 'Cambio a USD',
      date: '2026-11-25',
      amount: 6000,
      target_amount: 100,
      account_id: 'acc-dop',
      transfer_to_account_id: 'acc-usd',
      account: { id: 'acc-dop', name: 'Cuenta DOP', currency: 'DOP' },
      transfer_to_account: { id: 'acc-usd', name: 'Cuenta USD', currency: 'USD' },
    };

    const outgoing = resolveMovePresentation(transfer, 'acc-dop');
    expect(outgoing.displayType).toBe('expense');
    expect(outgoing.displayAmount).toBe(6000);
    expect(outgoing.displayCurrency).toBe('DOP');
    expect(outgoing.subtitle).toEqual({ key: 'to', name: 'Cuenta USD' });

    const incoming = resolveMovePresentation(transfer, 'acc-usd');
    expect(incoming.displayType).toBe('income');
    expect(incoming.sign).toBe('positive');
    expect(incoming.tone).toBe('income');
    expect(incoming.displayAmount).toBe(100);
    expect(incoming.displayCurrency).toBe('USD');
    expect(incoming.subtitle).toEqual({ key: 'from', name: 'Cuenta DOP' });
  });

  it('treats split children as expenses without sub-items', () => {
    const child: MoveRowData = {
      id: 'tx-3',
      type: 'income',
      description: 'Detalle',
      date: '2026-11-25',
      amount: 350,
      account_id: 'acc-1',
      is_split_child: true,
      items: [{ id: 'ignored', name: 'X', unit_price: 350 }],
    };

    const result = resolveMovePresentation(child, 'acc-1');
    expect(result.displayType).toBe('expense');
    expect(result.items).toHaveLength(0);
    expect(result.itemCount).toBe(0);
  });

  it('gives the account name apart when showAccountName is enabled (not for transfers)', () => {
    const expense: MoveRowData = {
      id: 'tx-4',
      type: 'expense',
      description: 'Supermercado Bravo',
      date: '2026-11-28',
      amount: 1450,
      account_id: 'acc-1',
      category: { name: 'Supermercado' },
      account: { name: 'Visa BHD', currency: 'DOP' },
    };

    const withAccount = resolveMovePresentation(expense, null, { showAccountName: true });
    expect(withAccount.subtitle).toEqual({ key: 'category', name: 'Supermercado' });
    expect(withAccount.accountSuffix).toBe('Visa BHD');
    expect(resolveMovePresentation(expense, null).accountSuffix).toBeNull();
  });

  it('names the kind of move with a key when there is no category', () => {
    const base = { id: 'tx-5', description: 'X', date: '2026-11-28', amount: 10, account_id: 'acc-1' };
    expect(resolveMovePresentation({ ...base, type: 'expense' }, null).subtitle).toEqual({ key: 'movement' });
    // T8 (doc 07): an uncategorised income used to read "TRANSFERENCIA".
    expect(resolveMovePresentation({ ...base, type: 'income' }, null).subtitle).toEqual({ key: 'movement' });
    expect(
      resolveMovePresentation({ ...base, type: 'expense', items: [{ id: 'i', name: 'A', unit_price: 10 }] }, null).subtitle,
    ).toEqual({ key: 'split' });
    expect(resolveMovePresentation({ ...base, type: 'transfer' }, null).subtitle).toEqual({ key: 'transfer' });
    expect(
      resolveMovePresentation({ ...base, type: 'transfer', transfer_to_account_id: 'acc-1', account_id: 'acc-2' }, 'acc-1').subtitle,
    ).toEqual({ key: 'from', name: null });
  });

  it('shows neutral transfer with "between" accounts when no activeAccountId scopes the ledger', () => {
    const transfer: MoveRowData = {
      id: 'tx-6',
      type: 'transfer',
      description: 'Paso entre cuentas',
      date: '2026-12-05',
      amount: 12000,
      account_id: 'acc-bhd',
      transfer_to_account_id: 'acc-pop',
      account: { id: 'acc-bhd', name: 'Nómina BHD', currency: 'DOP' },
      transfer_to_account: { id: 'acc-pop', name: 'Ahorro USD Popular', currency: 'USD' },
    };

    const presentation = resolveMovePresentation(transfer, null, { showAccountName: true });
    expect(presentation.displayType).toBe('transfer');
    expect(presentation.sign).toBe('none');
    expect(presentation.tone).toBe('muted');
    expect(presentation.subtitle).toEqual({
      key: 'between',
      from: 'Nómina BHD',
      to: 'Ahorro USD Popular',
    });
    expect(presentation.accountSuffix).toBeNull();
  });

  it('keeps transfer direction subtitles ("to"/"from") when list_transactions sets type from account perspective', () => {
    const scopedTransfer: MoveRowData = {
      id: 'tx-7',
      type: 'expense',
      original_type: 'transfer',
      description: 'Paso entre cuentas',
      date: '2026-12-05',
      amount: 12000,
      account_id: 'acc-bhd',
      transfer_to_account_id: 'acc-pop',
      account: { id: 'acc-bhd', name: 'Nómina BHD', currency: 'DOP' },
      transfer_to_account: { id: 'acc-pop', name: 'Ahorro USD Popular', currency: 'USD' },
      items: [{ id: 'dgii', name: 'Comisión DGII 0.15%', unit_price: 18 }],
    };

    const presentation = resolveMovePresentation(scopedTransfer, 'acc-bhd', { showAccountName: true });
    expect(presentation.displayType).toBe('expense');
    expect(presentation.sign).toBe('negative');
    expect(presentation.subtitle).toEqual({ key: 'to', name: 'Ahorro USD Popular' });
    expect(presentation.accountSuffix).toBeNull();
  });
});
