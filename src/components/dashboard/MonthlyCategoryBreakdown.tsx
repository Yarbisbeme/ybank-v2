'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ArrowRight, PieChart } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useDashboardSpending } from '@/hooks/useMetrics';
import { categoryDistribution } from '@/lib/spending';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useYBankStore } from '@/store/useYBankStore';
import { Button, Skeleton, formatMoney } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';

const SEGMENT_TONES = ['bg-ink', 'bg-ink-2', 'bg-line-strong'] as const;

/** Editorial top-3 category distribution with single segmented bar on --canvas. */
export default function MonthlyCategoryBreakdown() {
  const { currency, preferredRate } = useYBankStore();
  const t = useTranslations('home');
  const locale = useLocale();
  // Complete figures from Postgres (the table only holds one page of movements).
  const {
    data: spendingRows = [],
    isLoading,
    isError,
    refetch,
    window: spendWindow,
  } = useDashboardSpending();

  // The month in the app's language (no hard-coded month list).
  const monthName = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date());
  const title = t('breakdownTitle', { month: monthName });

  const distribution = useMemo(
    () =>
      categoryDistribution(
        spendingRows,
        spendWindow.monthStart,
        {
          currency,
          // No rate: the other currency is left out, never added 1:1.
          rate: preferredRate?.rate ?? null,
        },
        3,
      ),
    [spendingRows, spendWindow.monthStart, currency, preferredRate],
  );

  if (isLoading) {
    return (
      <div className="py-5 border-b border-line lg:border-b-0 lg:py-0 flex flex-col gap-3.5">
        <Skeleton variant="line" className="w-40" />
        <Skeleton variant="line" className="w-full h-2" />
        <Skeleton variant="tile" />
      </div>
    );
  }

  if (isError) {
    return (
      <section aria-label={title} className="py-5 border-b border-line lg:border-b-0 lg:py-0 flex flex-col gap-3">
        <h2 className="title text-ink">{title}</h2>
        <div
          role="alert"
          className="rounded-panel border border-line bg-surface px-4 py-3 flex items-center justify-between gap-3 small text-debit"
        >
          <span>{t('errorBreakdown')}</span>
          <Button variant="secondary" size="sm" onClick={() => { void refetch(); }}>
            {t('retry')}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={title}
      className="py-5 border-b border-line lg:border-b-0 lg:py-0 flex flex-col gap-3.5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="title text-ink">{title}</h2>
        <Link
          href="/transactions"
          className="small text-ink-2 hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap"
        >
          <span>{t('seeMonth')}</span>
          <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
        </Link>
      </div>

      {distribution.excluded.length > 0 ? (
        <p className="nav text-pending font-medium">
          {t('onlyCurrencySpend', { currency })}
        </p>
      ) : null}

      {distribution.items.length === 0 ? (
        <EmptyState
          icon={<PieChart size={22} strokeWidth={2} />}
          title={t('breakdownEmptyTitle')}
          description={t('breakdownEmptyBody')}
        />
      ) : (
        <>
          <div className="flex w-full h-2 gap-0.5" aria-hidden="true">
            {distribution.items.map((item, idx) => (
              <div
                key={item.name ?? '∅'}
                className={cn(
                  'h-full rounded-chip transition-all duration-250',
                  SEGMENT_TONES[idx] ?? 'bg-line-strong',
                )}
                style={{ width: `${item.sharePct}%` }}
              />
            ))}
          </div>

          <div className="flex flex-col gap-2.5">
            {distribution.items.map((item, idx) => (
              <div key={item.name ?? '∅'} className="flex items-baseline justify-between gap-2.5 small">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    aria-hidden="true"
                    className={cn('h-2 w-2 rounded-chip shrink-0', SEGMENT_TONES[idx] ?? 'bg-line-strong')}
                  />
                  {/* Category names are the person's data; "no category" is the app's words. */}
                  <span className={cn('text-ink truncate', item.isLead ? 'font-semibold' : 'font-medium')}>
                    {item.name ?? t('uncategorized')}
                  </span>
                  <span className="nav text-ink-3 tabular-nums shrink-0">{item.sharePct}%</span>
                </div>
                <span className="font-semibold text-ink tabular-nums shrink-0">
                  {distribution.hasConverted ? '≈ ' : ''}
                  {formatMoney(item.total, { currency })}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
