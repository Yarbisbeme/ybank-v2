import { describe, expect, it } from 'vitest';
import { computeCreditHealth, resolveHealthMeterMode } from './health-meter';

// Returns message keys and their values, not sentences: every client (web, mobile) words them in
// its language from the shared catalog (home.health.*).
describe('computeCreditHealth', () => {
  it('classifies optimal, elevated, and risk utilization bands', () => {
    expect(
      computeCreditHealth({ totalLimit: 100000, totalUsed: 25000 }),
    ).toMatchObject({
      hasLimit: true,
      utilizationPercent: 25,
      available: 75000,
      level: 'optimal',
      badge: 'optimal',
      headline: { key: 'optimal' },
    });

    expect(
      computeCreditHealth({ totalLimit: 100000, totalUsed: 45000 }),
    ).toMatchObject({
      hasLimit: true,
      utilizationPercent: 45,
      level: 'elevated',
      badge: 'elevated',
      headline: { key: 'elevated' },
    });

    expect(
      computeCreditHealth({ totalLimit: 100000, totalUsed: 75000 }),
    ).toMatchObject({
      hasLimit: true,
      utilizationPercent: 75,
      level: 'risk',
      badge: 'risk',
      headline: { key: 'risk' },
    });
  });

  it('highlights upcoming cutoff dates within 5 days when there is balance used', () => {
    const res = computeCreditHealth({
      totalLimit: 50000,
      totalUsed: 10000,
      nearestCutoffDays: 3,
    });
    expect(res.headline).toEqual({ key: 'cutoffSoon', days: 3 });
  });

  it('handles zero credit limit safely without pretending a limit exists', () => {
    expect(computeCreditHealth({ totalLimit: 0, totalUsed: 0 })).toMatchObject({
      hasLimit: false,
      utilizationPercent: 0,
      clampedPercent: 0,
      available: 0,
      badge: 'noLimit',
      headline: { key: 'noLimit' },
    });
  });
});

describe('resolveHealthMeterMode', () => {
  it('follows strict precedence so errors and missing data never invent a score', () => {
    expect(
      resolveHealthMeterMode({
        isLoading: true,
        isError: true,
        isRateUnavailable: true,
        hasCards: false,
        totalLimit: 0,
      }),
    ).toBe('loading');

    expect(
      resolveHealthMeterMode({
        isError: true,
        isRateUnavailable: true,
        hasCards: true,
        totalLimit: 50000,
      }),
    ).toBe('error');

    expect(
      resolveHealthMeterMode({
        isRateUnavailable: true,
        hasCards: true,
        totalLimit: 50000,
      }),
    ).toBe('rateUnavailable');

    expect(
      resolveHealthMeterMode({
        hasCards: false,
        totalLimit: 0,
      }),
    ).toBe('noCards');

    expect(
      resolveHealthMeterMode({
        hasCards: true,
        totalLimit: 0,
      }),
    ).toBe('noLimit');

    expect(
      resolveHealthMeterMode({
        hasCards: true,
        totalLimit: Number.NaN,
      }),
    ).toBe('noLimit');

    expect(
      resolveHealthMeterMode({
        hasCards: true,
        totalLimit: 10000,
      }),
    ).toBe('active');
  });
});
