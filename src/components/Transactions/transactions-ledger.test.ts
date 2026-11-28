import { describe, expect, it } from 'vitest';
import {
  formatDayGroupLabel,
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

describe('formatDayGroupLabel', () => {
  it('returns Hoy, Ayer, same-year short date, and previous-year date', () => {
    expect(formatDayGroupLabel('2026-11-28', ANCHOR)).toBe('Hoy');
    expect(formatDayGroupLabel('2026-11-27T18:10:00Z', ANCHOR)).toBe('Ayer');
    expect(formatDayGroupLabel('2026-11-25', ANCHOR)).toMatch(/^25 nov/i);
    expect(formatDayGroupLabel('2025-12-31', ANCHOR)).toMatch(
      /^31 dic.*2025$/i,
    );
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
