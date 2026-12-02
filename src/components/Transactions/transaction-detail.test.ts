import { describe, expect, it } from 'vitest';
import type { Tag } from '@/types';
import {
  extractTransactionTagNames,
  resolveDetailMeta,
} from './transaction-detail';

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

describe('resolveDetailMeta', () => {
  it('identifies itemized expenses and sums subtransactions in cents', () => {
    expect(
      resolveDetailMeta({
        type: 'expense',
        transfer_to_account_id: null,
        items: [
          { unit_price: '0.10' },
          { unit_price: 0.2 },
          { unit_price: '1250' },
        ] as never,
      }),
    ).toEqual({
      kind: 'expense',
      showBreakdown: true,
      itemsTotal: 1250.3,
    });
  });

  it('keeps automatic subtransactions visible for third-party DGII transfers', () => {
    expect(
      resolveDetailMeta({
        type: 'transfer',
        transfer_to_account_id: null,
        items: [{ unit_price: 20000 }, { unit_price: 30 }] as never,
      }),
    ).toEqual({
      kind: 'transferThirdParty',
      showBreakdown: true,
      itemsTotal: 20030,
    });
  });

  it('hides the breakdown section for plain own-account transfers with no items', () => {
    expect(
      resolveDetailMeta({
        type: 'transfer',
        transfer_to_account_id: 'acc-2',
        items: [],
      }),
    ).toEqual({
      kind: 'transferOwn',
      showBreakdown: false,
      itemsTotal: 0,
    });
  });
});
