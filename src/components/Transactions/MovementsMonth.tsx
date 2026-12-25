'use client';

import { useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useDashboardSpending, useMonthSavings } from '@/hooks/useMetrics';
import { monthSpendTotals } from '@/lib/spending';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useFilterStore } from '@/store/useFilterStore';
import { useYBankStore } from '@/store/useYBankStore';
import { Money, Skeleton } from '@/components/atoms';

/**
 * Movimientos opens with the month in one line, "Entró" and "Salió", the same figures and order as Inicio
 * (owner approved the Movimientos critique on 2026-12-21, point 1). The list only holds one page,
 * so the figures come from the same complete queries as Inicio. With a filter on, the line leaves:
 * the month's figures would not describe the filtered list, and the list has no totals of its own.
 */
export function MovementsMonth() {
  const t = useTranslations('home');
  const locale = useLocale();
  const { currency, preferredRate } = useYBankStore();
  const filters = useFilterStore();
  const searchParams = useSearchParams();
  const { data: spendingRows = [], isLoading, isError, window: spendWindow } = useDashboardSpending();
  const { data: savingsRow, isLoading: incomeLoading } = useMonthSavings(currency);

  const totals = useMemo(
    () => monthSpendTotals(spendingRows, spendWindow, { currency, rate: preferredRate?.rate ?? null }),
    [spendingRows, spendWindow, currency, preferredRate],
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
  if (filtered || isError) return null;

  const monthName = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date());
  const monthTitle = monthName.charAt(0).toLocaleUpperCase(locale) + monthName.slice(1);
  const income =
    savingsRow && savingsRow.currency === currency && savingsRow.income !== null ? Number(savingsRow.income) : null;

  return (
    <section data-testid="movements-month" aria-label={monthTitle} className="flex flex-col gap-1">
      <span className="small text-ink-2">{monthTitle}</span>
      {/* Both figures land together: "Entró" comes first, so arriving late it would push "Salió". */}
      {isLoading || incomeLoading ? (
        <Skeleton variant="line" className="w-56" />
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
          {income !== null ? (
            <span data-testid="movements-month-in" data-value={income} className="flex items-baseline gap-1.5">
              <span className="small text-ink-2">{t('monthIn')}</span>
              {savingsRow?.converted === true ? (
                <span aria-label={t('approximate')} className="text-ink-2">≈</span>
              ) : null}
              <Money value={income} currency={currency} size="amount" className="font-bold text-ink" />
            </span>
          ) : null}
          <span data-testid="movements-month-out" data-value={totals.current} className="flex items-baseline gap-1.5">
            <span className="small text-ink-2">{t('monthOut')}</span>
            {totals.hasConverted ? (
              <span aria-label={t('approximate')} className="text-ink-2">≈</span>
            ) : null}
            <Money value={totals.current} currency={currency} size="amount" className="font-bold text-ink" />
          </span>
        </p>
      )}
    </section>
  );
}
