'use client';

import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useDashboardSpending } from '@/hooks/useMetrics';
import { dayOutTotals } from '@/lib/spending';
import { useFilterStore } from '@/store/useFilterStore';
import { useYBankStore } from '@/store/useYBankStore';
import { formatMoney } from '@/components/atoms';

/**
 * Beside each day in Movimientos, what went out that day, small and grey (owner approved the
 * critique on 2026-12-21, point 5). The figure comes from the complete per-day totals, not from
 * the page, so a day split across two pages still adds up whole. Days before last month, days
 * with nothing out and days that cannot be added up (no rate) show nothing. With a filter on,
 * no day shows a figure: the day's total would not describe the filtered rows.
 */
export function useDayOutAside() {
  const t = useTranslations('home');
  const { currency, preferredRate } = useYBankStore();
  const filters = useFilterStore();
  const searchParams = useSearchParams();
  const { data: rows = [] } = useDashboardSpending();
  const days = useMemo(
    () => dayOutTotals(rows, { currency, rate: preferredRate?.rate ?? null }),
    [rows, currency, preferredRate],
  );
  const filtered = Boolean(
    filters.type ||
      filters.categoryId ||
      filters.startDate ||
      filters.endDate ||
      filters.tagId ||
      filters.search ||
      filters.accountId ||
      searchParams.get('accountId'),
  );

  return useCallback(
    (dateKey: string) => {
      const day = filtered ? undefined : days.get(dateKey);
      if (!day) return null;
      const amount = (day.converted ? '≈ ' : '') + formatMoney(day.total, { currency, sign: 'negative' });
      return (
        <span data-testid="day-out" data-value={day.total} className="font-normal tabular-nums">
          <span className="sr-only">{t('monthOut')} </span>
          {amount}
        </span>
      );
    },
    [days, filtered, currency, t],
  );
}
