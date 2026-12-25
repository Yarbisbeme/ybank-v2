'use client';

import { useId, useMemo } from 'react';
import Link from 'next/link';
import { ArrowRight, PieChart } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useDashboardSpending, useMonthSavings } from '@/hooks/useMetrics';
import { categoryDistribution, monthSpendTotals, type CategoryDistributionItem } from '@/lib/spending';
import { monthCompareShape, monthFlowShape } from '@/lib/month-flow';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useYBankStore } from '@/store/useYBankStore';
import { waitingForRate } from '@/lib/currency-totals';
import { Button, Money, Skeleton, TOUCH_AREA, formatMoney } from '@/components/atoms';
import { EmptyState, MonthFlow } from '@/components/molecules';

// ink-3 (not line-strong) for the third part: line-strong vanished on the dark canvas.
const SEGMENT_TONES = ['bg-ink', 'bg-ink-2', 'bg-ink-3'] as const;
const segmentTone = (item: CategoryDistributionItem, idx: number) =>
  item.isOther ? 'bg-line-strong' : SEGMENT_TONES[idx] ?? 'bg-line-strong';

/**
 * The month on Inicio (owner picked option A of the mockup on 2026-12-25): what came in and what
 * went out over one bar that is what came in, with what went out at its right end; a swipe, a tap
 * or the dots show this month's spending next to all of last month. It reads without a sentence
 * under it. Phones: "<Mes>"; where it went is in Movimientos.
 * Tablet and desktop: "Cómo va <mes>": the same block, then where it went (top 3 + Otros).
 */
export default function MonthlyCategoryBreakdown() {
  const { currency, preferredRate, rateUnavailable } = useYBankStore();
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
  // What came in this month: the same query as "Ahorro de <mes>", so no second request.
  const { data: savingsRow, isLoading: incomeLoading } = useMonthSavings(currency);

  // The month in the app's language (no hard-coded month list).
  const monthName = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date());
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

  const monthTitle = monthName.charAt(0).toLocaleUpperCase(locale) + monthName.slice(1);

  // Phones: "<Mes>"; tablet and desktop: "Cómo va <mes>".
  // One heading names the section; the hidden wording is left out of its name.
  const headingId = useId();
  const paceTitle = t('paceTitle', { month: monthName });
  const heading = (
    <h2 id={headingId} className="title text-ink">
      <span className="md:hidden">{monthTitle}</span>
      <span className="hidden md:inline">{paceTitle}</span>
    </h2>
  );
  const prevMonthName = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date(y, m - 1, 1));
  const shortMonth = (date: Date) => new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'short' }).format(date);
  const money = (value: number) => approx + formatMoney(value, { currency });

  // "Entró" waits for its own figure and is left out when there is no rate to add it up.
  const income = savingsRow && savingsRow.currency === currency && savingsRow.income !== null ? Number(savingsRow.income) : null;
  const incomeApprox = savingsRow?.converted === true ? '≈ ' : '';
  const figure = (testId: string, label: string, value: number, isApprox: boolean, align: 'start' | 'end') => (
    <div
      data-testid={testId}
      data-month-figure
      data-value={value}
      className={cn('flex flex-col gap-1', align === 'end' ? 'items-end' : 'items-start')}
    >
      <span className="small text-ink-2">{label}</span>
      <span className="flex items-baseline gap-1 text-ink">
        {isApprox ? (
          <span aria-label={t('approximate')} className="money-l text-ink-2">≈</span>
        ) : null}
        <Money value={value} currency={currency} size="l" />
      </span>
    </div>
  );
  const compareShape = monthCompareShape(totals.current, totals.previousFull);
  const monthFlow = (
    <MonthFlow
      testId="home-month"
      inFigure={income !== null ? figure('home-month-in', t('monthIn'), income, Boolean(incomeApprox), 'start') : null}
      outFigure={figure('home-month-out', t('monthOut'), totals.current, Boolean(approx), income !== null ? 'end' : 'start')}
      note={
        distribution.excluded.length > 0 ? (
          <span className="caption text-pending font-medium">{t('onlyCurrencySpend', { currency })}</span>
        ) : null
      }
      flow={income !== null ? monthFlowShape(income, totals.current) : null}
      flowLabel={t('monthFlowLabel', {
        income: incomeApprox + formatMoney(income ?? 0, { currency }),
        spend: money(totals.current),
      })}
      compare={
        compareShape
          ? {
              shape: compareShape,
              currentMonth: shortMonth(new Date()),
              previousMonth: shortMonth(new Date(y, m - 1, 1)),
              current: money(totals.current),
              previous: money(totals.previousFull),
              label: t('monthCompareLabel', {
                month: monthName,
                current: money(totals.current),
                prevMonth: prevMonthName,
                previous: money(totals.previousFull),
              }),
            }
          : null
      }
      labels={{
        carousel: monthTitle,
        flow: t('monthViewFlow'),
        compare: t('monthViewCompare', { month: monthName, prevMonth: prevMonthName }),
      }}
    />
  );

  // Spending in the other currency and no rate yet: wait with the total, not "Solo gastos en DOP".
  const rateWait = waitingForRate(totals.excluded.length > 0, Boolean(preferredRate?.rate), rateUnavailable);

  // The block waits for both figures, in its own shape, so nothing under it moves when they land.
  if (isLoading || incomeLoading || rateWait) {
    return (
      <div data-testid="home-month" data-loading="true" className="py-5 md:py-0 flex flex-col gap-3.5">
        <Skeleton variant="line" className="h-6 w-32" />
        <div className="flex justify-between gap-4">
          <div className="flex flex-col gap-2">
            <Skeleton variant="line" className="w-12" />
            <Skeleton variant="line" className="h-5 w-36" />
          </div>
          <div className="flex flex-col items-end gap-2">
            <Skeleton variant="line" className="w-12" />
            <Skeleton variant="line" className="h-5 w-32" />
          </div>
        </div>
        <Skeleton variant="line" className="h-2.5 w-full" />
        <div className="h-6" />
      </div>
    );
  }

  if (isError) {
    return (
      <section aria-labelledby={headingId} data-testid="home-month" className="py-5 md:py-0 flex flex-col gap-3">
        {heading}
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
      aria-labelledby={headingId}
      data-testid="home-month"
      className="py-5 md:py-0 flex flex-col gap-3.5"
    >
      <div className="flex items-baseline justify-between gap-2">
        {heading}
        <Link
          href="/transactions"
          data-testid="category-see-month"
          className={`${TOUCH_AREA} relative small text-ink-2 hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap`}
        >
          <span>{t('seeMonth')}</span>
          <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
        </Link>
      </div>

      {monthFlow}

      {/* From here on, tablet and desktop. A real saving against the same point of last month
          is news, so it stays; no badge, no "−". */}
      {totals.savingsDeltaPct !== null && totals.savingsDeltaPct > 0 ? (
        <span
          data-testid="month-saving"
          data-percent={totals.savingsDeltaPct}
          className="hidden md:block small text-credit font-medium tabular-nums"
        >
          {t('lessThanLastMonth', { percent: totals.savingsDeltaPct, date: prevSameDayLabel })}
        </span>
      ) : null}

      {distribution.items.length === 0 ? (
        <div className="hidden md:flex flex-col gap-3.5 pt-3 border-t border-line">
          <EmptyState
            icon={<PieChart size={22} strokeWidth={2} />}
            title={t('breakdownEmptyTitle')}
            description={t('breakdownEmptyBody')}
          />
        </div>
      ) : (
        <>
          {/* Two bars in a row read as one: on tablet and desktop the second one is named. */}
          <span className="hidden md:block label text-ink-2 pt-3 border-t border-line">{t('byCategory')}</span>

          <div className="hidden md:flex w-full h-2 gap-0.5" aria-hidden="true">
            {distribution.items.map((item, idx) => (
              <div
                key={item.isOther ? 'other' : item.name ?? '∅'}
                className={cn('h-full rounded-chip', segmentTone(item, idx))}
                style={{ width: `${item.sharePct}%` }}
              />
            ))}
          </div>

          <table className="hidden md:table w-full border-collapse small">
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
                  <td className="w-12 caption text-ink-2 tabular-nums">{item.sharePct}%</td>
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
