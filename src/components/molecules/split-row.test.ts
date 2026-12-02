import { describe, expect, it } from 'vitest';
import { computeSplitSummary } from './split-row';

describe('computeSplitSummary', () => {
  it('handles 0.1 + 0.2 = 0.3 accurately in cents', () => {
    expect(computeSplitSummary('0.30', ['0.10', '0.20'])).toEqual({
      totalTarget: 0.3,
      totalSplit: 0.3,
      remaining: 0,
      isBalanced: true,
      status: 'balanced',
    });
  });

  it('detects missing and excess amounts', () => {
    expect(computeSplitSummary(1000, ['400', '250.50'])).toEqual({
      totalTarget: 1000,
      totalSplit: 650.5,
      remaining: 349.5,
      isBalanced: false,
      status: 'missing',
    });

    expect(computeSplitSummary(500, ['300', '250'])).toEqual({
      totalTarget: 500,
      totalSplit: 550,
      remaining: -50,
      isBalanced: false,
      status: 'over',
    });
  });

  it('requires a positive target to be balanced', () => {
    expect(computeSplitSummary(0, ['0'])).toEqual({
      totalTarget: 0,
      totalSplit: 0,
      remaining: 0,
      isBalanced: false,
      status: 'missing',
    });
  });
});
