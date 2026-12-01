import { describe, expect, it } from 'vitest';
import { computeCreditHealth } from './health-meter';

// Returns message keys and their values, not sentences: every client (web, mobile) words them in
// its language from the shared catalog (home.health.*).
describe('computeCreditHealth', () => {
  it('classifies optimal, elevated, and risk utilization bands', () => {
    expect(
      computeCreditHealth({ totalLimit: 100000, totalUsed: 25000 }),
    ).toMatchObject({
      utilizationPercent: 25,
      available: 75000,
      level: 'optimal',
      badge: 'optimal',
      headline: { key: 'optimal' },
    });

    expect(
      computeCreditHealth({ totalLimit: 100000, totalUsed: 45000 }),
    ).toMatchObject({
      utilizationPercent: 45,
      level: 'elevated',
      badge: 'elevated',
      headline: { key: 'elevated' },
    });

    expect(
      computeCreditHealth({ totalLimit: 100000, totalUsed: 75000 }),
    ).toMatchObject({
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

  it('handles zero credit limit safely', () => {
    expect(computeCreditHealth({ totalLimit: 0, totalUsed: 0 })).toMatchObject({
      utilizationPercent: 0,
      clampedPercent: 0,
      available: 0,
      badge: 'noLimit',
      headline: { key: 'noLimit' },
    });
  });
});
