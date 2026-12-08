'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { useAccountMonthMetrics, useCreditCardSummaries } from '@/hooks/useMetrics';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/atoms';
import { sortAccountsByPrimary } from './account-carousel';
import { buildAccountDetailMetrics } from './account-detail';
import { CreditCardPanel } from './CreditCardPanel';
import { MonthLedgerPanel } from './MonthLedgerPanel';

/**
 * Desktop: one height whatever the account or its state, so swiping cards or a state that
 * finishes loading never moves Movimientos (owner, 2026-12-08). Mobile: the content's height, so
 * a short panel leaves no gap; the carousel animates the change (SmoothHeight). Both panels use it.
 * A 10 px gutter inside the scroll box (−mx/px) lets a marked ledger row's background and focus
 * ring breathe around its text instead of being clipped flush to it; the text stays aligned.
 */
const ACCOUNT_PANEL_FRAME = 'flex flex-col pt-5 pb-2 -mx-2.5 px-2.5 lg:h-[380px] lg:py-0 lg:overflow-y-auto';

/** The panel beside the stack on /accounts: a credit card's panel, or the month of any other account. */
export default function AccountInsightSection() {
  const searchParams = useSearchParams();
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

  const {
    data: metricsRow,
    isLoading: isLoadingMetrics,
    isError: isMetricsError,
    refetch: refetchMetrics,
  } = useAccountMonthMetrics(activeAccount?.id);
  const isCard = activeAccount?.type === 'credit_card';
  const cardList = useMemo(() => (activeAccount && isCard ? [activeAccount] : []), [activeAccount, isCard]);
  const { summaries } = useCreditCardSummaries(cardList);
  const cardSummary = activeAccount ? summaries.get(activeAccount.id) ?? null : null;
  // Dollar side of a dual card, if any (its figures come inside the card's summary and cycle).
  const secondaryAccount =
    (activeAccount && isCard && accounts.find((a) => a.linked_card_id === activeAccount.id)) || null;
  const { data: secondaryMetrics } = useAccountMonthMetrics(secondaryAccount?.id);

  const t = useTranslations('accounts');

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

  if (!activeAccount) {
    return isLoadingAccounts ? (
      <div data-testid="account-panel" className={cn(ACCOUNT_PANEL_FRAME, 'gap-3')}>
        <Skeleton variant="line" className="w-48" label={t('summary.loading')} />
        <Skeleton variant="tile" className="h-12 w-64" />
      </div>
    ) : null;
  }

  // Savings, checking and cash: the month as a ledger (component 2).
  return (
    <div aria-label={t('summary.region')} data-testid="account-panel" className={ACCOUNT_PANEL_FRAME}>
      <MonthLedgerPanel
        // A new account is a new panel: its figures appear at once, nothing animates the switch.
        key={activeAccount.id}
        account={activeAccount}
        row={metricsRow ?? null}
        metrics={metrics}
        status={metricsRow ? 'ready' : isMetricsError ? 'error' : isLoadingMetrics ? 'loading' : 'ready'}
        onRetry={() => void refetchMetrics()}
      />
    </div>
  );
}
