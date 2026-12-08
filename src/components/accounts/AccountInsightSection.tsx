'use client';

import { useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { monthName, shortDate } from '@/shared/i18n/format';
import { useSearchParams } from 'next/navigation';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { useAccountMonthMetrics, useCreditCardSummaries } from '@/hooks/useMetrics';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import {
  AchievementBadge,
  Money,
  Skeleton,
  formatMoney,
} from '@/components/atoms';
import { sortAccountsByPrimary } from './account-carousel';
import { buildAccountDetailMetrics } from './account-detail';
import { CreditCardPanel } from './CreditCardPanel';

/**
 * Desktop: one height whatever the account or its state, so swiping cards or a state that
 * finishes loading never moves Movimientos (owner, 2026-12-08). Mobile: the content's height, so
 * a short panel leaves no gap; the carousel animates the change (SmoothHeight). Component 2 reuses it.
 */
const ACCOUNT_PANEL_FRAME = 'flex flex-col pt-5 pb-2 lg:h-[380px] lg:p-0 lg:overflow-y-auto';

/** The panel beside the stack on /accounts: a credit card's panel, or the month of any other account. */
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
  const secondaryAccount =
    (activeAccount && isCard && accounts.find((a) => a.linked_card_id === activeAccount.id)) || null;
  const { data: secondaryMetrics } = useAccountMonthMetrics(secondaryAccount?.id);

  const t = useTranslations('accounts');
  const locale = useLocale();

  const metrics = useMemo(() => {
    if (!activeAccount) {
      return null;
    }
    return buildAccountDetailMetrics(activeAccount, metricsRow ?? null, new Date(), cardSummary);
  }, [activeAccount, metricsRow, cardSummary]);

  if (activeAccount && isCard) {
    return (
      <div aria-label={t('summary.region')} data-testid="account-panel" className={ACCOUNT_PANEL_FRAME}>
        <CreditCardPanel
          // A new card is a new panel: its figures appear at once, nothing animates the switch.
          key={activeAccount.id}
          card={activeAccount}
          secondary={secondaryAccount}
          summary={cardSummary}
          metrics={isLoadingMetrics && !metricsRow ? null : metrics}
          secondarySpend={secondaryAccount ? Number(secondaryMetrics?.month_spend ?? 0) : null}
        />
      </div>
    );
  }

  if (isLoadingAccounts || (isLoadingMetrics && !metricsRow)) {
    return (
      <div data-testid="account-panel" className={cn(ACCOUNT_PANEL_FRAME, 'gap-3')}>
        <Skeleton variant="line" className="w-48" label={t('summary.loading')} />
        <Skeleton variant="tile" className="h-12 w-64" />
      </div>
    );
  }

  if (!activeAccount || !metrics) {
    return null;
  }

  // Savings, checking and cash: today's month view, redesigned in component 2.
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

  return (
    <div
      aria-label={t('summary.region')}
      data-testid="account-panel"
      className={cn(ACCOUNT_PANEL_FRAME, 'gap-5')}
    >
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

      <div className="flex flex-col border-t border-line pt-3.5 min-h-24 justify-start lg:min-h-22">
        {hasAttentionItems ? (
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
