export type SplitStatus = 'balanced' | 'missing' | 'over';

export interface SplitSummary {
  totalTarget: number;
  totalSplit: number;
  remaining: number;
  isBalanced: boolean;
  status: SplitStatus;
}

function toCents(value: number | string): number {
  const num =
    typeof value === 'string'
      ? value.trim() === ''
        ? 0
        : Number(value)
      : value;
  if (!Number.isFinite(num)) {
    return 0;
  }
  return Math.round(num * 100);
}

/** Computes split totals in integer cents to prevent floating-point drift. */
export function computeSplitSummary(
  target: number | string,
  itemAmounts: (number | string)[],
): SplitSummary {
  const targetCents = toCents(target);
  const splitCents = itemAmounts.reduce<number>(
    (sum, item) => sum + toCents(item),
    0,
  );
  const remainingCents = targetCents - splitCents;
  const isBalanced = targetCents > 0 && remainingCents === 0;
  const status: SplitStatus = isBalanced
    ? 'balanced'
    : remainingCents < 0
      ? 'over'
      : 'missing';

  return {
    totalTarget: targetCents / 100,
    totalSplit: splitCents / 100,
    remaining: remainingCents / 100,
    isBalanced,
    status,
  };
}
