import { describe, expect, it } from 'vitest';
import type { Tag } from '@/types';
import {
  extractTransactionTagNames,
  movementOfRow,
  receiptView,
  type MovementRow,
} from './movement-receipt';

const TAGS: Tag[] = [
  { id: 't-1', user_id: 'u1', name: 'Quincena' } as Tag,
  { id: 't-2', user_id: 'u1', name: 'Casa' } as Tag,
];

describe('extractTransactionTagNames', () => {
  it('reads joined transaction_tags rows and deduplicates names', () => {
    expect(
      extractTransactionTagNames([
        { tag: { id: 't-1', name: 'Quincena' } },
        { tag: { id: 't-1', name: 'Quincena' } },
        { tag: { id: 't-2', name: 'Casa' } },
      ]),
    ).toEqual(['Quincena', 'Casa']);
  });

  it('resolves raw tag IDs against the catalog tags', () => {
    expect(extractTransactionTagNames(['t-2', 'missing', 't-1'], TAGS)).toEqual([
      'Casa',
      'Quincena',
    ]);
  });

  it('returns empty list when there are no tags', () => {
    expect(extractTransactionTagNames(undefined, TAGS)).toEqual([]);
  });
});

const ACCOUNTS = [
  { id: 'payroll', currency: 'DOP' as const, linked_card_id: null },
  { id: 'dollars', currency: 'USD' as const, linked_card_id: null },
  { id: 'card', currency: 'DOP' as const, linked_card_id: null },
  { id: 'card-usd', currency: 'USD' as const, linked_card_id: 'card' },
];
const move = (over: Partial<MovementRow>): MovementRow => ({
  id: 't1',
  type: 'expense',
  account_id: 'payroll',
  description: 'QA',
  date: '2026-12-15',
  amount: 100,
  ...over,
});
const items = (...rows: { name: string; unit_price: number; tax_rule_id?: string }[]) => rows as MovementRow['items'];

describe('movementOfRow', () => {
  it('leaves a row alone when it already says what it is', () => {
    const row = move({ original_type: 'expense' });
    expect(movementOfRow(row)).toEqual({ movement: row, whole: true });
  });

  it('a transfer sent, listed as spending inside its account, is still a transfer', () => {
    const { movement, whole } = movementOfRow(move({ type: 'expense', original_type: 'transfer' }));
    expect(movement.type).toBe('transfer');
    expect(whole).toBe(true);
  });

  it('a transfer received carries what arrived, so it must be read whole', () => {
    const { movement, whole } = movementOfRow(move({ type: 'income', original_type: 'transfer' }));
    expect(movement.type).toBe('transfer');
    expect(whole).toBe(false);
  });
});

describe('receiptView', () => {
  it('spending leaves the card, income goes into it', () => {
    expect(receiptView(move({}), ACCOUNTS)).toMatchObject({ direction: 'out', sign: 'negative', kind: 'expense' });
    expect(receiptView(move({ type: 'income' }), ACCOUNTS)).toMatchObject({ direction: 'in', sign: 'positive' });
  });

  it('between own accounts it goes from one card to the other, without a sign or its automatic line', () => {
    const view = receiptView(
      move({ type: 'transfer', transfer_to_account_id: 'card', items: items({ name: 'Monto Transferido', unit_price: 100 }) }),
      ACCOUNTS,
    );
    expect(view).toMatchObject({ direction: 'between', sign: 'none', destinationCardId: 'card', parts: [], arrived: null });
  });

  it('to someone else: one card, what was sent and the tax, in the words of the app', () => {
    const view = receiptView(
      move({
        type: 'transfer',
        items: items(
          { name: 'Comisión DGII (0.15%)', unit_price: 4.5, tax_rule_id: 'r' },
          { name: 'Monto Transferido', unit_price: 3000 },
        ),
      }),
      ACCOUNTS,
    );
    expect(view).toMatchObject({ kind: 'transferThirdParty', direction: 'out', sign: 'negative', destinationCardId: null });
    expect(view.parts.map((p) => p.label)).toEqual([{ key: 'sent' }, { key: 'tax', rate: '0.15%' }]);
  });

  it('between currencies says what arrived and the saved rate, never one of its own', () => {
    const base = { type: 'transfer' as const, transfer_to_account_id: 'dollars', amount: 6000, target_amount: 100 };
    expect(receiptView(move({ ...base, exchange_rate: 60 }), ACCOUNTS).arrived).toEqual({ amount: 100, currency: 'USD', rate: 60 });
    expect(receiptView(move(base), ACCOUNTS).arrived).toEqual({ amount: 100, currency: 'USD', rate: null });
  });

  it('the dollar side of a dual card is the same card, in dollars', () => {
    expect(receiptView(move({ account_id: 'card-usd' }), ACCOUNTS)).toMatchObject({ sourceCardId: 'card', currency: 'USD' });
  });

  it("an expense's items keep the names the person gave them", () => {
    const view = receiptView(move({ items: items({ name: 'Comida', unit_price: 60 }, { name: '', unit_price: 40 }) }), ACCOUNTS);
    expect(view.parts.map((p) => p.label)).toEqual([{ key: 'name', name: 'Comida' }, { key: 'unnamed' }]);
  });

  it('knows where it came from', () => {
    expect(receiptView(move({ origin: 'email_auto' }), ACCOUNTS).fromEmail).toBe(true);
    expect(receiptView(move({ origin: 'scheduled' }), ACCOUNTS).fromSchedule).toBe(true);
    expect(receiptView(move({ origin: 'manual' }), ACCOUNTS)).toMatchObject({ fromEmail: false, fromSchedule: false, fromStatement: false });
  });
});
