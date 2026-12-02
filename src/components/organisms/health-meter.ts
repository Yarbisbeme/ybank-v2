export type CreditHealthLevel = 'optimal' | 'elevated' | 'risk';

export type HealthMeterMode =
  | 'loading'
  | 'error'
  | 'rateUnavailable'
  | 'noCards'
  | 'noLimit'
  | 'active';

export interface HealthMeterModeInput {
  isLoading?: boolean;
  isError?: boolean;
  isRateUnavailable?: boolean;
  hasCards?: boolean;
  totalLimit: number;
}

/** Strict state precedence for HealthMeter so missing data or errors never invent a score. */
export function resolveHealthMeterMode({
  isLoading = false,
  isError = false,
  isRateUnavailable = false,
  hasCards = true,
  totalLimit,
}: HealthMeterModeInput): HealthMeterMode {
  if (isLoading) return 'loading';
  if (isError) return 'error';
  if (isRateUnavailable) return 'rateUnavailable';
  if (!hasCards) return 'noCards';
  if (!Number.isFinite(totalLimit) || totalLimit <= 0) return 'noLimit';
  return 'active';
}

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
  hasLimit: boolean;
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
      hasLimit: false,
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
    hasLimit: true,
    utilizationPercent,
    clampedPercent,
    available,
    level,
    badge: level,
    headline,
  };
}
