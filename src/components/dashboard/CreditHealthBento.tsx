'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAccounts } from '@/hooks/useCatalogs';
import { useModalStore } from '@/store/useModalStore';
import { useYBankStore } from '@/store/useYBankStore';
import { HealthMeter } from '@/components/organisms';
import { useCreditHealth } from '@/hooks/useMetrics';
import { useGettingStartedGuiding } from '@/hooks/useGettingStarted';
import { visibleCards } from '@/lib/credit-card';

/**
 * Inicio's credit health. Every figure comes from credit_health (Postgres, doc 09 H1–H6): the
 * totals in the currency shown, each card converted at its bank's rate, and the days to the
 * nearest cutoff (0 = today; none without a cutoff day). The browser only shows them.
 */
export default function CreditHealthBento() {
  const { currency } = useYBankStore();
  const {
    data: accounts = [],
    isLoading: isLoadingAccounts,
    isError: isAccountsError,
    refetch: refetchAccounts,
  } = useAccounts();
  const openModal = useModalStore((state) => state.openModal);
  const t = useTranslations('health');
  const guiding = useGettingStartedGuiding();

  const activeCreditCards = useMemo(
    () => visibleCards(accounts.filter((a) => a.type === 'credit_card' && a.is_active)),
    [accounts],
  );
  const hasCards = activeCreditCards.length > 0;
  const {
    data: health,
    isLoading: isLoadingHealth,
    isError: isHealthError,
    refetch: refetchHealth,
  } = useCreditHealth(currency);

  const isLoading = (isLoadingAccounts && accounts.length === 0) || (hasCards && isLoadingHealth);
  const isError = isAccountsError || (hasCards && isHealthError);
  // Without a rate Postgres returns NULL totals instead of mixing currencies: say so.
  const isRateUnavailable = Boolean(health?.rate_missing);

  return (
    <HealthMeter
      variant="ink"
      mobileVariant="quiet"
      cardCount={activeCreditCards.length}
      totalLimit={Number(health?.total_limit ?? 0)}
      totalUsed={Number(health?.total_used ?? 0)}
      currency={currency}
      nearestCutoffDays={health?.days_to_cutoff ?? null}
      isLoading={isLoading}
      isError={isError}
      isRateUnavailable={isRateUnavailable}
      hasCards={hasCards}
      actionHref={hasCards ? '/accounts' : undefined}
      actionLabel={hasCards ? t('improve') : t('addCard')}
      onAction={!hasCards && !guiding ? () => openModal('account') : undefined}
      onRetry={() => {
        void refetchAccounts();
        void refetchHealth();
      }}
      className="h-full"
    />
  );
}
