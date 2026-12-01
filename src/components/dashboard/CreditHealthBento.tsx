'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAccounts } from '@/hooks/useCatalogs';
import { useModalStore } from '@/store/useModalStore';
import { useYBankStore } from '@/store/useYBankStore';
import { HealthMeter } from '@/components/organisms';
import { useCreditCardSummaries } from '@/hooks/useMetrics';
import { visibleCards } from '@/lib/credit-card';

/** Connects active credit card utilization and currency conversion state to HealthMeter ink block. */
export default function CreditHealthBento() {
  const { currency, preferredRate, isCalculatingRate } = useYBankStore();
  const { data: accounts = [], isLoading } = useAccounts();
  const openModal = useModalStore((state) => state.openModal);
  const t = useTranslations('health');

  // One entry per card: the dollar side of a dual card is inside its summary.
  const cards = useMemo(
    () => visibleCards(accounts.filter((a) => a.type === 'credit_card' && a.is_active)),
    [accounts],
  );
  const { summaries } = useCreditCardSummaries(cards);

  const hasRate = Boolean(preferredRate?.rate);
  // A rate is needed to convert dollar debt into the shared limit, or a card in
  // another currency into the one shown.
  const needsRate = cards.some(
    (card) =>
      card.currency !== currency || (summaries.get(card.id)?.debt_secondary ?? 0) > 0,
  );
  const isWaitingForRate = needsRate && !hasRate && isCalculatingRate;
  const isRateUnavailable = needsRate && !hasRate && !isCalculatingRate;
  const isActuallyLoading = (isLoading && accounts.length === 0) || isWaitingForRate;

  const creditStats = useMemo(() => {
    if (cards.length === 0 || isWaitingForRate || isRateUnavailable) {
      return null;
    }

    let totalLimit = 0;
    let totalUsed = 0;

    for (const card of cards) {
      const summary = summaries.get(card.id);
      // Cards without a limit have no "used" share (only debt): left out of the meter.
      if (!summary || summary.available === null || !summary.credit_limit) {
        continue;
      }
      let rateMultiplier = 1;
      if (preferredRate && preferredRate.rate) {
        if (currency === 'DOP' && summary.currency === 'USD') {
          rateMultiplier = preferredRate.rate;
        } else if (currency === 'USD' && summary.currency === 'DOP') {
          rateMultiplier = 1 / preferredRate.rate;
        }
      }
      const limit = Number(summary.credit_limit);
      // Postgres already converted the dollar debt into "available".
      totalLimit += limit * rateMultiplier;
      totalUsed += Math.max(0, limit - Number(summary.available)) * rateMultiplier;
    }

    const today = new Date().getDate();
    const nearestCutoff = cards.reduce((prev, curr) => {
      const day = curr.cutoff_day || 30;
      const diff = day > today ? day - today : 30 - today + day;
      return diff < prev ? diff : prev;
    }, 31);

    return {
      totalLimit,
      totalUsed,
      nearestCutoff,
    };
  }, [cards, summaries, currency, preferredRate, isWaitingForRate, isRateUnavailable]);

  return (
    <HealthMeter
      variant="ink"
      totalLimit={creditStats?.totalLimit ?? 0}
      totalUsed={creditStats?.totalUsed ?? 0}
      currency={currency}
      nearestCutoffDays={creditStats?.nearestCutoff ?? null}
      isLoading={isActuallyLoading}
      isRateUnavailable={isRateUnavailable}
      hasCards={cards.length > 0}
      actionHref={cards.length > 0 ? '/accounts' : undefined}
      actionLabel={cards.length > 0 ? t('improve') : t('addCard')}
      onAction={cards.length === 0 ? () => openModal('account') : undefined}
      className="h-full"
    />
  );
}
