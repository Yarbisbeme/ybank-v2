import { describe, expect, it } from 'vitest';
import {
  buildActiveFilterChips,
  countLedgerFilters,
  dayGroup,
  inferPeriodPreset,
  resolvePeriodRange,
  summarizeByCurrency,
} from './transactions-ledger';

const ANCHOR = new Date(2026, 10, 28); // 2026-11-28

describe('resolvePeriodRange & inferPeriodPreset', () => {
  it('resolves all, month, lastMonth, and 7d bounds locally', () => {
    expect(resolvePeriodRange('all', ANCHOR)).toEqual({
      startDate: null,
      endDate: null,
    });
    expect(resolvePeriodRange('month', ANCHOR)).toEqual({
      startDate: '2026-11-01',
      endDate: '2026-11-28',
    });
    expect(resolvePeriodRange('lastMonth', ANCHOR)).toEqual({
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    });
    expect(resolvePeriodRange('7d', ANCHOR)).toEqual({
      startDate: '2026-11-22',
      endDate: '2026-11-28',
    });
  });

  it('infers matching presets and falls back to custom for arbitrary dates', () => {
    expect(inferPeriodPreset(null, null, ANCHOR)).toBe('all');
    expect(inferPeriodPreset('2026-11-01', '2026-11-28', ANCHOR)).toBe('month');
    expect(inferPeriodPreset('2026-10-01', '2026-10-31', ANCHOR)).toBe(
      'lastMonth',
    );
    expect(inferPeriodPreset('2026-11-22', '2026-11-28', ANCHOR)).toBe('7d');
    expect(inferPeriodPreset('2026-11-10', '2026-11-15', ANCHOR)).toBe(
      'custom',
    );
  });
});

describe('dayGroup', () => {
  it('today, yesterday, or a date that says whether it is this year (words come from the catalog)', () => {
    expect(dayGroup('2026-11-28', ANCHOR)).toEqual({ key: 'today', isoDate: '2026-11-28', sameYear: true });
    expect(dayGroup('2026-11-27T18:10:00Z', ANCHOR)).toEqual({ key: 'yesterday', isoDate: '2026-11-27', sameYear: true });
    expect(dayGroup('2026-11-25', ANCHOR)).toEqual({ key: 'date', isoDate: '2026-11-25', sameYear: true });
    expect(dayGroup('2025-12-31', ANCHOR)).toEqual({ key: 'date', isoDate: '2025-12-31', sameYear: false });
  });
});

describe('summarizeByCurrency', () => {
  it('keeps DOP and USD separated and isolates transfers from net', () => {
    const summary = summarizeByCurrency([
      { type: 'income', amount: 10000, account: { currency: 'DOP' } },
      { type: 'expense', amount: 2500, account: { currency: 'DOP' } },
      {
        type: 'income',
        amount: 300,
        is_split_child: true,
        account: { currency: 'DOP' },
      },
      { type: 'transfer', amount: 5000, account: { currency: 'DOP' } },
      { type: 'expense', amount: 15.99, account: { currency: 'USD' } },
    ]);

    expect(summary.count).toBe(5);
    expect(summary.currencies).toEqual([
      { currency: 'DOP', net: 7200, transfer: 5000, count: 4 },
      { currency: 'USD', net: -15.99, transfer: 0, count: 1 },
    ]);
  });
});

describe('countLedgerFilters & buildActiveFilterChips', () => {
  const categories = [
    { id: 'c1', name: 'Alimentación', subcategories: [{ id: 'c1-sub', name: 'Supermercado' }] },
  ];
  const tags = [{ id: 't1', name: 'Hogar' }];
  const accounts = [{ id: 'a1', name: 'Nómina BHD' }];

  it('counts type, category (except transfer), date range, tagId, and accountId', () => {
    expect(
      countLedgerFilters({
        type: 'expense',
        categoryId: 'c1-sub',
        startDate: '2026-12-01',
        endDate: null,
        tagId: 't1',
        accountId: 'a1',
      }),
    ).toBe(5);

    expect(
      countLedgerFilters({
        type: 'transfer',
        categoryId: 'c1-sub',
        startDate: null,
        endDate: null,
        tagId: null,
        accountId: null,
      }),
    ).toBe(1);
  });

  it('builds visible chips for URL filters (?tagId, ?accountId) and resolves nested subcategories', () => {
    const chips = buildActiveFilterChips({
      type: 'expense',
      categoryId: 'c1-sub',
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      tagId: 't1',
      accountId: 'a1',
      categories,
      tags,
      accounts,
      typeLabels: { income: 'Ingresos', expense: 'Gastos', transfer: 'Traspasos' },
      dateRangeLabel: (start, end) => `${start} -> ${end}`,
    });

    expect(chips).toEqual([
      { id: 'tag', value: 'Hogar' },
      { id: 'account', value: 'Nómina BHD' },
      { id: 'type', value: 'Gastos' },
      { id: 'category', value: 'Supermercado' },
      { id: 'date', value: '2026-12-01 -> 2026-12-07' },
    ]);
  });
});
