export type CreditHealthLevel = 'optimal' | 'elevated' | 'risk';

export interface CreditHealthInput {
  totalLimit: number;
  totalUsed: number;
  nearestCutoffDays?: number | null;
}

/** Key of home.health.badge.* in the shared catalog. */
export type CreditHealthBadge = CreditHealthLevel | 'noLimit';

/** Key of home.health.headline.* and the values its message needs. */
export type CreditHealthHeadline =
  | { key: 'noLimit' | 'optimal' | 'elevated' | 'risk' }
  | { key: 'cutoffSoon'; days: number };

export interface CreditHealthResult {
  utilizationPercent: number;
  clampedPercent: number;
  available: number;
  level: CreditHealthLevel;
  badge: CreditHealthBadge;
  headline: CreditHealthHeadline;
}

/**
 * Credit utilization level and which insight to show. Returns message keys, not sentences, so
 * every client words it in its own language (src/shared/i18n).
 */
export function computeCreditHealth({
  totalLimit,
  totalUsed,
  nearestCutoffDays,
}: CreditHealthInput): CreditHealthResult {
  const safeLimit = Number.isFinite(totalLimit) ? Math.max(0, totalLimit) : 0;
  const safeUsed = Number.isFinite(totalUsed) ? Math.max(0, totalUsed) : 0;
  const available = safeLimit - safeUsed;

  if (safeLimit <= 0) {
    return {
      utilizationPercent: 0,
      clampedPercent: 0,
      available: 0,
      level: 'optimal',
      badge: 'noLimit',
      headline: { key: 'noLimit' },
    };
  }

  const utilizationPercent = Math.round((safeUsed / safeLimit) * 100);
  const clampedPercent = Math.max(0, Math.min(100, utilizationPercent));

  const level: CreditHealthLevel =
    utilizationPercent <= 30
      ? 'optimal'
      : utilizationPercent < 60
        ? 'elevated'
        : 'risk';

  const headline: CreditHealthHeadline =
    typeof nearestCutoffDays === 'number' && nearestCutoffDays <= 5 && safeUsed > 0
      ? { key: 'cutoffSoon', days: nearestCutoffDays }
      : { key: level };

  return {
    utilizationPercent,
    clampedPercent,
    available,
    level,
    badge: level,
    headline,
  };
}
