'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertTriangle, ArrowRight, CalendarClock, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMediaQuery, LG_UP } from '@/hooks/useMediaQuery';
import { Button, Skeleton, formatMoney, type CurrencyCode } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import {
  computeCreditHealth,
  resolveHealthMeterMode,
  type CreditHealthLevel,
} from './health-meter';

export interface HealthMeterProps {
  totalLimit: number;
  totalUsed: number;
  currency?: CurrencyCode;
  nearestCutoffDays?: number | null;
  isLoading?: boolean;
  isError?: boolean;
  isRateUnavailable?: boolean;
  hasCards?: boolean;
  variant?: 'surface' | 'ink';
  /** Use 'quiet' on Home mobile: a calm row on --canvas between the total and the cards (line above). */
  mobileVariant?: 'same' | 'quiet';
  cardCount?: number;
  actionHref?: string;
  actionLabel?: string;
  onAction?: () => void;
  onRetry?: () => void;
  className?: string;
}

const BADGE_CLASSES: Record<CreditHealthLevel, string> = {
  optimal: 'bg-surface-sunk text-credit',
  elevated: 'bg-surface-sunk text-pending',
  risk: 'bg-surface-sunk text-debit',
};

const BAR_CLASSES: Record<CreditHealthLevel, string> = {
  optimal: 'bg-credit',
  elevated: 'bg-pending',
  risk: 'bg-debit',
};

const STATUS_TEXT_INK: Record<CreditHealthLevel, string> = {
  optimal: 'text-credit',
  elevated: 'text-pending',
  risk: 'text-debit',
};

function HealthInkAction({
  href,
  onClick,
  label,
}: {
  href?: string;
  onClick?: () => void;
  label: string;
}) {
  const content = (
    <>
      <span>{label}</span>
      <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="self-start inline-flex items-center gap-1.5 body-strong health-card-ink-link hover:underline"
      >
        {content}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="self-start inline-flex items-center gap-1.5 body-strong health-card-ink-link hover:underline cursor-pointer"
      >
        {content}
      </button>
    );
  }
  return null;
}

/** Displays honest credit utilization in dark ink block, flat card, or quiet mobile strip. */
export function HealthMeter({
  totalLimit,
  totalUsed,
  currency = 'DOP',
  nearestCutoffDays = null,
  isLoading = false,
  isError = false,
  isRateUnavailable = false,
  hasCards = true,
  variant = 'surface',
  mobileVariant = 'same',
  cardCount,
  actionHref,
  actionLabel,
  onAction,
  onRetry,
  className,
}: HealthMeterProps) {
  const isDesktopLg = useMediaQuery(LG_UP);
  const isInk = variant === 'ink';
  const useQuietMobile = isInk && mobileVariant === 'quiet' && !isDesktopLg;
  const t = useTranslations('health');
  const mode = resolveHealthMeterMode({
    isLoading,
    isError,
    isRateUnavailable,
    hasCards,
    totalLimit,
  });

  const creditTitleLabel =
    typeof cardCount === 'number' && cardCount > 1
      ? t('creditCount', { count: cardCount })
      : t('creditSingle');

  if (mode === 'loading') {
    const skelClass = isInk ? 'health-card-ink-skeleton' : undefined;
    if (useQuietMobile) {
      return (
        <div className={cn('py-4 border-t border-line flex flex-col gap-2', className)}>
          <Skeleton variant="line" className="w-48" label={t('loading')} />
          <Skeleton variant="line" className="w-full h-1" />
        </div>
      );
    }
    return (
      <div
        className={cn(
          'rounded-panel border p-6 flex flex-col justify-between gap-4',
          isInk ? 'health-card-ink' : 'border-line bg-surface',
          className,
        )}
      >
        <Skeleton variant="line" className={cn('w-32', skelClass)} label={t('loading')} />
        <Skeleton variant="tile" className={skelClass} />
        <Skeleton variant="line" className={skelClass} />
      </div>
    );
  }

  if (mode === 'error') {
    if (useQuietMobile) {
      return (
        <section
          aria-label={t('title')}
          className={cn('py-4 border-t border-line flex items-center justify-between gap-3', className)}
        >
          <div className="flex items-baseline gap-2 flex-wrap small">
            <span className="font-semibold text-ink">{t('creditSingle')}</span>
            <span className="font-semibold text-debit">{t('errorBadge')}</span>
          </div>
          {onRetry ? (
            <Button variant="ghost" size="sm" onClick={onRetry}>
              {t('retry')}
            </Button>
          ) : null}
        </section>
      );
    }
    if (isInk) {
      return (
        <section
          aria-label={t('title')}
          className={cn(
            'rounded-panel border health-card-ink p-4 md:p-6 flex flex-col justify-between gap-3 md:gap-4',
            className,
          )}
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="title text-current">{t('title')}</h2>
            <span className="small text-debit">{t('errorBadge')}</span>
          </div>
          <div>
            <p className="title-s text-current">{t('errorTitle')}</p>
            <p className="body health-card-ink-muted mt-1.5">{t('errorBody')}</p>
          </div>
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry} className="self-start">
              {t('retry')}
            </Button>
          ) : null}
        </section>
      );
    }

    return (
      <div className={cn('rounded-panel border border-line bg-surface', className)}>
        <EmptyState
          tone="error"
          icon={<AlertTriangle size={22} strokeWidth={2} />}
          title={t('errorTitle')}
          description={t('errorBody')}
          action={
            onRetry ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                {t('retry')}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  if (mode === 'rateUnavailable') {
    if (useQuietMobile) {
      return (
        <section
          aria-label={t('title')}
          className={cn('py-4 border-t border-line flex items-center justify-between gap-3', className)}
        >
          <div className="flex items-baseline gap-2 flex-wrap small">
            <span className="font-semibold text-ink">{t('partialTitle')}</span>
            <span className="text-ink-2">{t('missingRateShort')}</span>
          </div>
          {actionHref ? (
            <Link href={actionHref} className="caption text-ink-2 hover:text-ink whitespace-nowrap inline-flex items-center gap-1">
              <span>{t('viewDetail')}</span>
              <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
            </Link>
          ) : null}
        </section>
      );
    }
    if (isInk) {
      return (
        <section
          aria-label={t('title')}
          className={cn(
            'rounded-panel border health-card-ink p-4 md:p-6 flex flex-col justify-between gap-3 md:gap-4',
            className,
          )}
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="title text-current">{t('title')}</h2>
            <span className="small text-pending">{t('errorBadge')}</span>
          </div>
          <div>
            <p className="title-s text-current">{t('rateUnavailableTitle')}</p>
            <p className="body health-card-ink-muted mt-1.5">{t('rateUnavailableBody')}</p>
          </div>
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry} className="self-start">
              {t('retry')}
            </Button>
          ) : null}
        </section>
      );
    }

    return (
      <div className={cn('rounded-panel border border-line bg-surface', className)}>
        <EmptyState
          tone="error"
          icon={<AlertTriangle size={22} strokeWidth={2} />}
          title={t('rateUnavailableTitle')}
          description={t('rateUnavailableBody')}
          action={
            onRetry ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                {t('retry')}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  if (mode === 'noCards') {
    if (useQuietMobile) {
      return (
        <section
          aria-label={t('title')}
          data-testid="credit-no-cards-row"
          className={cn('py-4 border-t border-line flex items-center justify-between gap-3', className)}
        >
          <span className="small text-ink-2">{t('noCardsTitle')}</span>
          {onAction ? (
            <button
              type="button"
              onClick={onAction}
              data-testid="credit-add-card"
              className="y2-appear caption font-semibold text-ink hover:underline whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
            >
              <span>{actionLabel ?? t('addCard')}</span>
              <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </section>
      );
    }
    if (isInk) {
      return (
        <section
          aria-label={t('title')}
          className={cn(
            'rounded-panel border health-card-ink p-4 md:p-6 flex flex-col justify-between gap-3 md:gap-4',
            className,
          )}
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="title text-current">{t('title')}</h2>
            <span className="small health-card-ink-muted">{t('noCardsBadge')}</span>
          </div>

          <div>
            <p className="title-s text-current">{t('noCardsTitle')}</p>
            <p className="body health-card-ink-muted mt-1.5">{t('noCardsBody')}</p>
          </div>

          <HealthInkAction
            href={actionHref}
            onClick={onAction}
            label={actionLabel ?? t('addCard')}
          />
        </section>
      );
    }

    return (
      <div className={cn('rounded-panel border border-line bg-surface', className)}>
        <EmptyState
          icon={<ShieldCheck size={22} strokeWidth={2} />}
          title={t('noCardsTitle')}
          description={t('noCardsBody')}
        />
      </div>
    );
  }

  if (mode === 'noLimit') {
    if (useQuietMobile) {
      return (
        <section
          aria-label={t('title')}
          className={cn('py-4 border-t border-line flex items-center justify-between gap-3', className)}
        >
          <div className="flex items-baseline gap-2 flex-wrap small">
            <span className="font-semibold text-ink">{creditTitleLabel}</span>
            <span className="font-semibold text-pending">{t('badge.noLimit')}</span>
          </div>
          {actionHref ? (
            <Link href={actionHref} className="caption text-ink-2 hover:text-ink whitespace-nowrap inline-flex items-center gap-1">
              <span>{t('configureLimit')}</span>
              <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
            </Link>
          ) : null}
        </section>
      );
    }
    if (isInk) {
      return (
        <section
          aria-label={t('title')}
          className={cn(
            'rounded-panel border health-card-ink p-4 md:p-6 flex flex-col justify-between gap-3 md:gap-4',
            className,
          )}
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="title text-current">{t('title')}</h2>
            <span className="small text-pending">{t('badge.noLimit')}</span>
          </div>

          <div>
            <p className="title-s text-current">{t('noLimitTitle')}</p>
            <p className="body health-card-ink-muted mt-1.5">{t('headline.noLimit')}</p>
          </div>

          <HealthInkAction
            href={actionHref}
            onClick={onAction}
            label={actionHref ? t('configureLimit') : (actionLabel ?? t('configureLimit'))}
          />
        </section>
      );
    }

    return (
      <section
        aria-label={t('usageTitle')}
        className={cn(
          'rounded-panel border border-line bg-surface p-5 flex flex-col gap-3',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="title-s text-ink">{t('usageTitle')}</h2>
          <span className="label rounded-chip px-2 py-0.5 bg-surface-sunk text-pending">
            {t('badge.noLimit')}
          </span>
        </div>
        <p className="body-strong text-ink">{t('noLimitTitle')}</p>
        <p className="small text-ink-2">{t('headline.noLimit')}</p>
      </section>
    );
  }

  const health = computeCreditHealth({
    totalLimit,
    totalUsed,
    nearestCutoffDays,
  });

  // The insight is a key + values (health-meter.ts); the catalog words it.
  const headline =
    health.headline.key === 'cutoffSoon'
      ? t('headline.cutoffSoon', { days: health.headline.days })
      : t(`headline.${health.headline.key}`);

  const showCutoffIcon =
    typeof nearestCutoffDays === 'number' &&
    nearestCutoffDays <= 5 &&
    totalUsed > 0;

  const quietRightText =
    typeof nearestCutoffDays === 'number'
      ? t('cutoffDays', { days: nearestCutoffDays })
      : t('seeCards');

  if (isInk) {
    if (useQuietMobile) {
      return (
        <section
          aria-label={t('title')}
          className={cn('py-4 border-t border-line flex flex-col gap-2', className)}
        >
          <div className="flex items-center justify-between gap-2.5 min-w-0">
            <div className="flex items-baseline gap-2 flex-wrap small tabular-nums">
              <span className="font-semibold text-ink">{creditTitleLabel}</span>
              <span className="text-ink-2 font-medium" data-testid="credit-usage" data-percent={health.utilizationPercent}>
                {health.utilizationPercent}% {t('usedSuffix')}
              </span>
              <span className={cn('caption font-semibold', STATUS_TEXT_INK[health.level])}>
                {t(`badge.${health.badge}`)}
              </span>
            </div>

            {actionHref ? (
              <Link
                href={actionHref}
                className="caption font-medium text-ink-2 hover:text-ink whitespace-nowrap shrink-0 inline-flex items-center gap-1"
              >
                <span>{quietRightText}</span>
                <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          <div
            role="meter"
            aria-label={t('usedPercentLabel')}
            aria-valuenow={health.clampedPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1 w-full overflow-hidden rounded-chip bg-surface-sunk"
          >
            <div
              className={cn(
                'h-full rounded-chip transition-all duration-250',
                BAR_CLASSES[health.level],
              )}
              style={{ width: `${health.clampedPercent}%` }}
            />
          </div>
        </section>
      );
    }

    return (
      <section
        aria-label={t('title')}
        className={cn(
          'rounded-panel border health-card-ink p-4 md:p-6 flex flex-col justify-between gap-2.5 md:gap-4',
          className,
        )}
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="title text-current">{t('title')}</h2>
          <span className={cn('small', STATUS_TEXT_INK[health.level])}>
            {t(`badge.${health.badge}`)}
          </span>
        </div>

        <div>
          <p className="tabular-nums">
            <span className="display">{health.utilizationPercent}%</span>{' '}
            <span className="body health-card-ink-muted">{t('usedSuffix')}</span>
          </p>
          <p className="small health-card-ink-muted mt-1 tabular-nums">
            {t('availableAmount', {
              available: formatMoney(health.available, { currency }),
            })}
          </p>
        </div>

        <div
          role="meter"
          aria-label={t('usedPercentLabel')}
          aria-valuenow={health.clampedPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2 w-full overflow-hidden rounded-chip health-card-ink-track"
        >
          <div
            className={cn(
              'h-full transition-all duration-250',
              BAR_CLASSES[health.level],
            )}
            style={{ width: `${health.clampedPercent}%` }}
          />
        </div>

        <p className="body health-card-ink-muted">{headline}</p>

        <HealthInkAction
          href={actionHref}
          onClick={onAction}
          label={actionLabel ?? t('improve')}
        />
      </section>
    );
  }

  return (
    <section
      aria-label={t('usageTitle')}
      className={cn(
        'rounded-panel border border-line bg-surface p-5 flex flex-col gap-4',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="title-s text-ink">{t('usageTitle')}</h2>

        <span
          className={cn(
            'label rounded-chip px-2 py-0.5',
            BADGE_CLASSES[health.level],
          )}
        >
          {t(`badge.${health.badge}`)}
        </span>
      </div>

      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="money-l text-ink tabular-nums">
            {health.utilizationPercent}%
          </p>
          <p className="small text-ink-2 mt-1">{t('limitUsed')}</p>
        </div>

        <div className="text-right">
          <span className="amount tabular-nums text-ink">
            {formatMoney(health.available, { currency })}
          </span>
          <p className="small text-ink-2 mt-0.5">{t('available')}</p>
        </div>
      </div>

      <div
        role="progressbar"
        aria-label={t('usedPercentLabel')}
        aria-valuenow={health.clampedPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-chip bg-surface-sunk"
      >
        <div
          className={cn(
            'h-full rounded-chip transition-all duration-250',
            BAR_CLASSES[health.level],
          )}
          style={{ width: `${health.clampedPercent}%` }}
        />
      </div>

      <div className="flex items-start gap-2.5 border-t border-line pt-3">
        {showCutoffIcon ? (
          <CalendarClock size={16} strokeWidth={2} className="text-pending shrink-0 mt-0.5" />
        ) : health.level === 'risk' ? (
          <AlertTriangle size={16} strokeWidth={2} className="text-debit shrink-0 mt-0.5" />
        ) : (
          <ShieldCheck size={16} strokeWidth={2} className="text-ink-2 shrink-0 mt-0.5" />
        )}
        <p className="small text-ink-2">{headline}</p>
      </div>
    </section>
  );
}
