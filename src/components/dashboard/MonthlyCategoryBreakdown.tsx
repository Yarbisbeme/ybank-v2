'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ArrowRight, PieChart } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useDashboardSpending } from '@/hooks/useMetrics';
import { categoryDistribution, monthSpendTotals, type CategoryDistributionItem } from '@/lib/spending';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useYBankStore } from '@/store/useYBankStore';
import { Button, Money, Skeleton, formatMoney } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';

// ink-3 (not line-strong) for the third part: line-strong vanished on the dark canvas.
const SEGMENT_TONES = ['bg-ink', 'bg-ink-2', 'bg-ink-3'] as const;
const segmentTone = (item: CategoryDistributionItem, idx: number) =>
  item.isOther ? 'bg-line-strong' : SEGMENT_TONES[idx] ?? 'bg-line-strong';

/** The month's spending: one figure, the same-day comparison, and where it went (top 3 + Otros). */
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

  const { distribution, totals } = useMemo(() => {
    // No rate: the other currency is left out, never added 1:1.
    const display = { currency, rate: preferredRate?.rate ?? null };
    return {
      distribution: categoryDistribution(spendingRows, spendWindow.monthStart, display, 3),
      totals: monthSpendTotals(spendingRows, spendWindow, display),
    };
  }, [spendingRows, spendWindow, currency, preferredRate]);

  // "al 7 de noviembre": last month only up to today's day, the same span as this month so far.
  const [y, m, d] = spendWindow.prevSameDay.split('-').map(Number);
  const prevSameDayLabel = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'long' }).format(
    new Date(y, m - 1, d),
  );
  const approx = distribution.hasConverted ? '≈ ' : '';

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

      {distribution.items.length === 0 ? (
        <>
          {distribution.excluded.length > 0 ? (
            <p className="nav text-pending font-medium">{t('onlyCurrencySpend', { currency })}</p>
          ) : null}
          <EmptyState
            icon={<PieChart size={22} strokeWidth={2} />}
            title={t('breakdownEmptyTitle')}
            description={t('breakdownEmptyBody')}
          />
        </>
      ) : (
        <>
          {/* The month's protagonist figure: the whole of the bar below. */}
          <div className="flex flex-col gap-1">
            <span className="small text-ink-2">{t('spentLabel')}</span>
            <span className="flex items-baseline gap-1.5 text-ink">
              {approx ? (
                <span aria-label={t('approximate')} className="money-hero-sub text-ink-2">≈</span>
              ) : null}
              <Money value={totals.current} currency={currency} size="hero-sub" />
            </span>
            {/* Only a real saving against the same point of last month; no badge, no "−". */}
            {totals.savingsDeltaPct !== null && totals.savingsDeltaPct > 0 ? (
              <span className="small text-credit font-medium tabular-nums">
                {t('lessThanLastMonth', { percent: totals.savingsDeltaPct, date: prevSameDayLabel })}
              </span>
            ) : null}
            {distribution.excluded.length > 0 ? (
              <span className="nav text-pending font-medium">{t('onlyCurrencySpend', { currency })}</span>
            ) : null}
          </div>

          <div className="flex w-full h-2 gap-0.5" aria-hidden="true">
            {distribution.items.map((item, idx) => (
              <div
                key={item.isOther ? 'other' : item.name ?? '∅'}
                className={cn('h-full rounded-chip', segmentTone(item, idx))}
                style={{ width: `${item.sharePct}%` }}
              />
            ))}
          </div>

          <table className="w-full border-collapse small">
            <caption className="sr-only">{t('breakdownCaption', { month: monthName })}</caption>
            <tbody>
              {distribution.items.map((item, idx) => (
                <tr key={item.isOther ? 'other' : item.name ?? '∅'} className="h-8">
                  <th scope="row" className="text-left font-medium text-ink">
                    <span className="flex items-center gap-2 min-w-0">
                      <span aria-hidden="true" className={cn('h-2 w-2 rounded-chip shrink-0', segmentTone(item, idx))} />
                      {/* Category names are the person's data; "no category" and "Otros" are the app's words. */}
                      <span className={cn('truncate', item.isLead && 'font-semibold')}>
                        {item.isOther ? t('breakdownOther') : item.name ?? t('uncategorized')}
                      </span>
                    </span>
                  </th>
                  <td className="w-12 nav text-ink-2 tabular-nums">{item.sharePct}%</td>
                  <td className="text-right font-semibold text-ink tabular-nums whitespace-nowrap">
                    {approx}
                    {formatMoney(item.total, { currency })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
