'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useAccounts } from '@/hooks/useCatalogs';
import { useCreditCardCycles, useCreditCardSummaries, useCreditHealth } from '@/hooks/useMetrics';
import { useGettingStartedGuiding } from '@/hooks/useGettingStarted';
import { visibleCards } from '@/lib/credit-card';
import { creditRailRows, type CreditRailRow } from '@/lib/credit-rail';
import { rdDateOf } from '@/lib/rd-date';
import {
  computeCreditHealth,
  resolveHealthMeterMode,
  type CreditHealthLevel,
} from '@/components/organisms/health-meter';
import { useModalStore } from '@/store/useModalStore';
import { useYBankStore } from '@/store/useYBankStore';
import { Button, Skeleton, formatMoney, type CurrencyCode } from '@/components/atoms';

const LEVEL_TEXT: Record<CreditHealthLevel, string> = {
  optimal: 'text-credit',
  elevated: 'text-pending',
  risk: 'text-debit',
};

const LEVEL_BAR: Record<CreditHealthLevel, string> = {
  optimal: 'bg-credit',
  elevated: 'bg-pending',
  risk: 'bg-debit',
};

/**
 * Inicio's "Crédito" on tablet and desktop: the total use (credit_health) and, first among what
 * asks for attention, one row per card with what is owed and when it cuts. Phones keep the quiet
 * row (CreditHealthBento); the detail of each card lives in Cuentas.
 */
export default function CreditRail() {
  const { currency } = useYBankStore();
  const t = useTranslations('health');
  const guiding = useGettingStartedGuiding();
  const openModal = useModalStore((state) => state.openModal);
  const {
    data: accounts = [],
    isLoading: isLoadingAccounts,
    isError: isAccountsError,
    refetch: refetchAccounts,
  } = useAccounts();

  const cards = useMemo(
    () => visibleCards(accounts.filter((a) => a.type === 'credit_card' && a.is_active)),
    [accounts],
  );
  const hasCards = cards.length > 0;
  const { summaries } = useCreditCardSummaries(cards);
  const { cycles } = useCreditCardCycles(cards);
  // Days to the cutoff counted on the Dominican calendar, like credit_card_cycle (today_rd).
  const today = rdDateOf(new Date().toISOString());
  const {
    data: health,
    isLoading: isLoadingHealth,
    isError: isHealthError,
    refetch: refetchHealth,
  } = useCreditHealth(currency);

  const totalLimit = Number(health?.total_limit ?? 0);
  const mode = resolveHealthMeterMode({
    isLoading: (isLoadingAccounts && accounts.length === 0) || (hasCards && isLoadingHealth),
    isError: isAccountsError || (hasCards && isHealthError),
    isRateUnavailable: Boolean(health?.rate_missing),
    hasCards,
    totalLimit,
  });

  const rows = creditRailRows(
    cards.map((card) => {
      const dollarSide = accounts.find((a) => a.linked_card_id === card.id);
      return {
        id: card.id,
        name: card.name,
        color: card.color || card.institution?.brand_color_primary || null,
        currency: card.currency,
        cutoffDay: card.cutoff_day ?? null,
        balance: Number(card.current_balance) || 0,
        secondary: dollarSide
          ? { currency: dollarSide.currency, balance: Number(dollarSide.current_balance) || 0 }
          : null,
      };
    }),
    summaries,
    cycles,
    today,
  );

  const cutoffText = (row: CreditRailRow) => {
    switch (row.cutoff.kind) {
      case 'days':
        return t('cutoffDays', { days: row.cutoff.days });
      case 'today':
        return t('cutoffDays', { days: 0 });
      case 'none':
        return t('noCutoff');
      default:
        return '';
    }
  };

  const debtText = (row: CreditRailRow) =>
    row.debts.length === 0
      ? t('noDebt')
      : t('owes', {
          amounts: row.debts
            .map((d) => formatMoney(d.amount, { currency: d.currency as CurrencyCode }))
            .join(' · '),
        });

  return (
    <section aria-label={t('creditSingle')} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="title text-ink">{t('creditSingle')}</h2>
        {hasCards ? (
          <Link
            href="/accounts"
            className="small text-ink-2 hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>{t('seeCards')}</span>
            <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
          </Link>
        ) : null}
      </div>

      {mode === 'loading' ? (
        <div className="flex flex-col gap-3">
          <Skeleton variant="line" className="w-48" label={t('loading')} />
          <Skeleton variant="line" className="w-full h-1" />
          <Skeleton variant="tile" />
        </div>
      ) : mode === 'error' ? (
        <div
          role="alert"
          data-testid="credit-error"
          className="rounded-panel border border-line bg-surface px-4 py-3 flex items-center justify-between gap-3 small text-debit"
        >
          <span>{t('errorTitle')}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void refetchAccounts();
              void refetchHealth();
            }}
          >
            {t('retry')}
          </Button>
        </div>
      ) : mode === 'noCards' ? (
        <div className="flex flex-col items-start gap-3" data-testid="credit-no-cards">
          <p className="small text-ink-2">{t('noCardsBody')}</p>
          {/* While "Primeros pasos" guides, it is Inicio's only invitation. */}
          {guiding ? null : (
            <Button
              variant="secondary"
              size="sm"
              className="y2-appear"
              onClick={() => openModal('account')}
              data-testid="credit-add-card"
            >
              {t('addCard')}
            </Button>
          )}
        </div>
      ) : (
        <>
          <CreditUsage
            mode={mode}
            totalLimit={totalLimit}
            totalUsed={Number(health?.total_used ?? 0)}
          />

          <ul aria-label={t('cardsRegion')} className="flex flex-col">
            {rows.map((row) => (
              <li
                key={row.id}
                data-testid="credit-card-row"
                data-account-id={row.id}
                className="border-b border-line last:border-b-0"
              >
                <Link
                  href={`/accounts?accountId=${row.id}`}
                  className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-3 rounded-control hover:bg-surface-sunk/60 transition-colors focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  <span
                    aria-hidden="true"
                    className="row-span-2 h-4.5 w-7 rounded-chip border border-line"
                    style={{ backgroundColor: row.color ?? 'var(--ink-3)' }}
                  />
                  <span className="small font-semibold text-ink truncate">{row.name}</span>
                  <span
                    data-testid="credit-card-cutoff"
                    data-kind={row.cutoff.kind}
                    data-days={row.cutoff.kind === 'days' ? row.cutoff.days : row.cutoff.kind === 'today' ? 0 : undefined}
                    className="caption text-ink-2 whitespace-nowrap"
                  >
                    {cutoffText(row)}
                  </span>
                  <span
                    data-testid="credit-card-debt"
                    data-has-debt={row.debts.length > 0 ? 'true' : 'false'}
                    className="col-start-2 col-span-2 caption text-ink-2 tabular-nums"
                  >
                    {debtText(row)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** "17% usado · Óptimo" and its bar; says so instead of a score when it cannot be known. */
function CreditUsage({
  mode,
  totalLimit,
  totalUsed,
}: {
  mode: 'rateUnavailable' | 'noLimit' | 'active';
  totalLimit: number;
  totalUsed: number;
}) {
  const t = useTranslations('health');
  if (mode === 'rateUnavailable') {
    return <p className="small text-pending font-medium">{t('missingRateShort')}</p>;
  }
  if (mode === 'noLimit') {
    return <p className="small text-ink-2" data-testid="credit-no-limit">{t('badge.noLimit')}</p>;
  }
  const health = computeCreditHealth({ totalLimit, totalUsed });
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-baseline gap-2 small tabular-nums">
        <span data-testid="credit-usage" data-percent={health.utilizationPercent} className="font-semibold text-ink">
          {health.utilizationPercent}% {t('usedSuffix')}
        </span>
        <span className={cn('caption font-semibold', LEVEL_TEXT[health.level])} data-testid="credit-badge" data-badge={health.badge}>
          {t(`badge.${health.badge}`)}
        </span>
      </p>
      <div
        role="meter"
        aria-label={t('usedPercentLabel')}
        aria-valuenow={health.clampedPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1 w-full overflow-hidden rounded-chip bg-surface-sunk"
      >
        <div
          className={cn('h-full rounded-chip', LEVEL_BAR[health.level])}
          style={{ width: `${health.clampedPercent}%` }}
        />
      </div>
    </div>
  );
}
