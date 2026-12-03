'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { monthName, shortDate } from '@/shared/i18n/format';
import { useSearchParams } from 'next/navigation';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { useAccountMonthMetrics, useCreditCardSummaries } from '@/hooks/useMetrics';
import { NextPaymentBlock } from './NextPaymentBlock';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import {
  AchievementBadge,
  Money,
  Skeleton,
  formatMoney,
} from '@/components/atoms';
import { sortAccountsByPrimary, type CreditUsageTone } from './account-carousel';
import { buildAccountDetailMetrics } from './account-detail';

const CREDIT_BAR_CLASSES: Record<CreditUsageTone, string> = {
  credit: 'bg-credit',
  pending: 'bg-pending',
  debit: 'bg-debit',
};

const CREDIT_TEXT_CLASSES: Record<CreditUsageTone, string> = {
  credit: 'text-credit',
  pending: 'text-pending',
  debit: 'text-debit',
};

/** Protagonist cash-flow summary, credit limit bar, and conditional attention items inside the /accounts stage. */
export default function AccountInsightSection() {
  const searchParams = useSearchParams();
  const openModal = useModalStore((state) => state.openModal);
  const urlAccountId = searchParams.get('accountId');

  const { data: accounts = [], isLoading: isLoadingAccounts } = useAccounts();
  const { data: profile } = useProfile();

  const sortedAccounts = useMemo(
    () => sortAccountsByPrimary(accounts, profile?.primary_account_id),
    [accounts, profile?.primary_account_id],
  );

  const activeAccount = useMemo(() => {
    if (sortedAccounts.length === 0) {
      return null;
    }
    return (
      sortedAccounts.find((acc) => acc.id === urlAccountId) ?? sortedAccounts[0]
    );
  }, [sortedAccounts, urlAccountId]);

  const { data: metricsRow, isLoading: isLoadingMetrics } = useAccountMonthMetrics(activeAccount?.id);
  const isCard = activeAccount?.type === 'credit_card';
  const cardList = useMemo(() => (activeAccount && isCard ? [activeAccount] : []), [activeAccount, isCard]);
  const { summaries } = useCreditCardSummaries(cardList);
  const cardSummary = activeAccount ? summaries.get(activeAccount.id) ?? null : null;
  // Dollar side of a dual card, if any (its figures come inside the card's summary and cycle).
  const secondaryCurrency =
    (activeAccount && accounts.find((a) => a.linked_card_id === activeAccount.id)?.currency) || null;

  const t = useTranslations('accounts');
  const locale = useLocale();

  const metrics = useMemo(() => {
    if (!activeAccount) {
      return null;
    }
    return buildAccountDetailMetrics(activeAccount, metricsRow ?? null, new Date(), cardSummary);
  }, [activeAccount, metricsRow, cardSummary]);

  if (isLoadingAccounts || (isLoadingMetrics && !metricsRow)) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton variant="line" className="w-48" label={t('summary.loading')} />
        <Skeleton variant="tile" className="h-12 w-64" />
      </div>
    );
  }

  if (!activeAccount || !metrics) {
    return null;
  }

  const hasAttentionItems =
    metrics.uncategorizedCount > 0 || metrics.showCutoffAlert;
  const isCutoffUrgent =
    metrics.daysUntilCutoff !== null && metrics.daysUntilCutoff <= 5;
  const lastMovementText = metrics.lastTransaction
    ? t('summary.lastMovement', {
        description: metrics.lastTransaction.description ?? t('summary.movementFallback'),
        date: shortDate(metrics.lastTransaction.date, locale),
      })
    : t('summary.noMovements');
  const month = monthName(metrics.monthIndex, locale);
  const prevMonth = monthName(metrics.prevMonthIndex, locale);

  const creditMeterBar = (
    <div
      role="meter"
      aria-label={t('bar.creditUsage')}
      aria-valuenow={metrics.creditPercent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-2.5 w-full overflow-hidden rounded-chip y2-track"
    >
      <div
        className={cn(
          'h-full transition-all duration-250',
          CREDIT_BAR_CLASSES[metrics.creditTone],
        )}
        style={{ width: `${metrics.creditPercent}%` }}
      />
    </div>
  );

  return (
    <div
      aria-label={t('summary.region')}
      className="flex flex-col gap-5 lg:h-full lg:justify-between"
    >
      {metrics.isCreditCard ? (
        <div className="flex flex-col justify-between gap-2 min-h-30">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="small text-ink-2">
                {t('summary.spend', { month })}
              </span>
              {activeAccount.include_in_net_worth === false ? (
                <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2">
                  {t('outsideCapital')}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <Money
                value={metrics.monthSpend}
                currency={activeAccount.currency}
                size="l"
              />
              {metrics.savingsDeltaPct !== null &&
              metrics.savingsDeltaPct > 0 ? (
                <AchievementBadge
                  label={t('summary.vsMonth', { percent: metrics.savingsDeltaPct, month: prevMonth })}
                />
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2 small">
              <span className="text-ink-2 tabular-nums">
                {t.rich('summary.usedOfLimit', {
                  used: formatMoney(metrics.creditUsed, { currency: activeAccount.currency }),
                  limit: formatMoney(metrics.creditLimit, { currency: activeAccount.currency }),
                  strong: (chunks) => <strong className="font-semibold text-ink">{chunks}</strong>,
                })}
              </span>
              <span
                className={cn(
                  'tabular-nums font-semibold',
                  CREDIT_TEXT_CLASSES[metrics.creditTone],
                )}
              >
                {metrics.creditPercent}%
              </span>
            </div>
            {creditMeterBar}
          </div>
        </div>
      ) : (
        <>
          <div className="md:hidden flex flex-col justify-between gap-2 min-h-30">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="small text-ink-2">
                  {t('summary.inflow', { month })}
                </span>
                {activeAccount.include_in_net_worth === false ? (
                  <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2">
                    {t('outsideCapital')}
                  </span>
                ) : null}
              </div>
              <Money
                value={metrics.monthInflow}
                currency={activeAccount.currency}
                size="l"
                tone={metrics.monthInflow > 0 ? 'income' : 'muted'}
                sign={metrics.monthInflow > 0 ? 'positive' : 'none'}
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2 small">
                <span className="text-ink-2">
                  {t('summary.outflow', { month })}
                </span>
                <span className="tabular-nums font-medium text-ink">
                  {metrics.monthOutflow > 0
                    ? `− ${formatMoney(metrics.monthOutflow, {
                        currency: activeAccount.currency,
                      })}`
                    : formatMoney(0, { currency: activeAccount.currency })}
                </span>
              </div>
              <p className="small text-ink-2 truncate">{lastMovementText}</p>
            </div>
          </div>

          <div className="hidden md:flex flex-col justify-between gap-2.5 min-h-30">
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="small text-ink-2">
                  {t('summary.inflow', { month })}
                </span>
                <Money
                  value={metrics.monthInflow}
                  currency={activeAccount.currency}
                  size="l"
                  tone={metrics.monthInflow > 0 ? 'income' : 'muted'}
                  sign={metrics.monthInflow > 0 ? 'positive' : 'none'}
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="small text-ink-2">
                  {t('summary.outflow', { month })}
                </span>
                <Money
                  value={metrics.monthOutflow}
                  currency={activeAccount.currency}
                  size="l"
                />
                {metrics.savingsDeltaPct !== null &&
                metrics.savingsDeltaPct > 0 ? (
                  <AchievementBadge
                    label={t('summary.vsMonth', { percent: metrics.savingsDeltaPct, month: prevMonth })}
                    className="self-start mt-0.5"
                  />
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="small text-ink-2 truncate">{lastMovementText}</p>
              {activeAccount.include_in_net_worth === false ? (
                <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2 shrink-0">
                  {t('outsideCapital')}
                </span>
              ) : null}
            </div>
          </div>
        </>
      )}

      <div className="flex flex-col border-t border-line pt-3.5 min-h-24 justify-start lg:min-h-22">
        {isCard ? (
          <>
            <NextPaymentBlock
              card={activeAccount}
              summary={cardSummary}
              secondaryCurrency={secondaryCurrency}
            />
            {metrics.uncategorizedCount > 0 && metrics.firstUncategorizedId ? (
              <div className="mt-2 flex min-h-10 items-center justify-between gap-3 border-t border-line pt-2">
                <span className="body-strong text-ink">
                  {t('summary.categorize', { count: metrics.uncategorizedCount })}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const id = metrics.firstUncategorizedId;
                    if (!id) return;
                    openModal('transaction', { transactionId: id, accountId: activeAccount.id });
                  }}
                  className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer shrink-0 rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  {t('summary.review')}
                </button>
              </div>
            ) : null}
          </>
        ) : hasAttentionItems ? (
          <>
            <h3 className="label text-ink-2 pb-1.5">{t('summary.attention')}</h3>

            {metrics.uncategorizedCount > 0 && metrics.firstUncategorizedId ? (
              <div className="flex min-h-10 items-center justify-between gap-3 py-1">
                <span className="body-strong text-ink">
                  {t('summary.categorize', { count: metrics.uncategorizedCount })}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const id = metrics.firstUncategorizedId;
                    if (!id) return;
                    // The modal loads the movement by id.
                    openModal('transaction', {
                      transactionId: id,
                      accountId: activeAccount.id,
                    });
                  }}
                  className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer shrink-0 rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  {t('summary.review')}
                </button>
              </div>
            ) : null}

            {metrics.showCutoffAlert && metrics.daysUntilCutoff !== null ? (
              <div
                className={cn(
                  'flex min-h-11 items-center justify-between gap-3 py-1.5',
                  metrics.uncategorizedCount > 0 && 'border-t border-line',
                )}
              >
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="body-strong text-ink truncate">
                    {t('summary.cutoffTitle', { name: activeAccount.name })}
                  </span>
                  <span
                    className={cn(
                      'label',
                      isCutoffUrgent ? 'text-pending' : 'text-ink-2',
                    )}
                  >
                    {t('summary.cutoffDay', { day: metrics.cutoffDay ?? '' })} ·{' '}
                    {metrics.daysUntilCutoff === 0
                      ? t('summary.cutoffToday')
                      : t('summary.cutoffIn', { days: metrics.daysUntilCutoff })}
                  </span>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <h3 className="label text-ink-2 pb-1.5">{t('summary.status')}</h3>
            <p className="small text-ink-2 py-1">
              {t('summary.allCategorized')}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
