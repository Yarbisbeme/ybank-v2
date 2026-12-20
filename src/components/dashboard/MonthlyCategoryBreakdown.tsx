'use client';

import { useId, useMemo } from 'react';
import Link from 'next/link';
import { ArrowRight, PieChart } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useDashboardSpending, useMonthSavings } from '@/hooks/useMetrics';
import { categoryDistribution, monthSpendTotals, paceBar, type CategoryDistributionItem } from '@/lib/spending';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useYBankStore } from '@/store/useYBankStore';
import { waitingForRate } from '@/lib/currency-totals';
import { Button, Money, Skeleton, TOUCH_AREA, formatMoney } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';

// ink-3 (not line-strong) for the third part: line-strong vanished on the dark canvas.
const SEGMENT_TONES = ['bg-ink', 'bg-ink-2', 'bg-ink-3'] as const;
const segmentTone = (item: CategoryDistributionItem, idx: number) =>
  item.isOther ? 'bg-line-strong' : SEGMENT_TONES[idx] ?? 'bg-line-strong';

/**
 * The month on Inicio.
 * Phones: "<Mes>" with what went out and what came in, the pace bar and one line on last month
 * at this date (owner approved the mockup on 2026-12-19); where it went is in Movimientos.
 * Tablet and desktop: "Cómo va <mes>": one figure, the same-day comparison, the pace bar and
 * where it went (top 3 + Otros).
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
  const pace = paceBar(totals);
  const prevMonthName = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date(y, m - 1, 1));
  const prevMonthTitle = prevMonthName.charAt(0).toLocaleUpperCase(locale) + prevMonthName.slice(1);
  const prevSameDayShort = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'short' }).format(
    new Date(y, m - 1, d),
  );
  const money = (value: number) => approx + formatMoney(value, { currency });

  // The bar is the whole of last month; the fill, this month so far; the mark, last month on
  // the same day. It is drawn already filled: nothing grows when the page opens.
  // Phones and desktop each draw their own (one is hidden), so each has its own test id.
  const paceTrack = (testId: string) =>
    pace ? (
      <div
        role="img"
        data-testid={testId}
        aria-label={t('paceLabel', {
          month: monthTitle,
          current: money(totals.current),
          date: prevSameDayLabel,
          previous: money(totals.previous),
          prevMonth: prevMonthName,
          full: money(totals.previousFull),
        })}
        data-pace-fill={pace.fillPct}
        data-pace-mark={pace.markPct}
        className="relative h-2 w-full rounded-chip bg-line-strong"
      >
        <div className="h-full rounded-chip bg-ink" style={{ width: `${pace.fillPct}%` }} />
        <span
          aria-hidden="true"
          className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-chip bg-ink-2"
          style={{ left: `${pace.markPct}%` }}
        />
      </div>
    ) : null;

  const paceBlock = pace ? (
    <div className="hidden md:flex flex-col gap-2">
      {paceTrack('month-pace')}
      <p className="caption text-ink-2 tabular-nums flex flex-wrap gap-x-4 gap-y-0.5">
        <span data-testid="month-pace-at">{t('paceAt', { date: prevSameDayShort, amount: money(totals.previous) })}</span>
        <span data-testid="month-pace-full" data-passed={pace.passedWholeMonth ? 'true' : 'false'}>
          {pace.passedWholeMonth
            ? t('pacePassed', { month: prevMonthName, amount: money(totals.previousFull) })
            : t('paceWhole', { month: prevMonthTitle, amount: money(totals.previousFull) })}
        </span>
      </p>
    </div>
  ) : null;

  // Phones: what went out and what came in, side by side; then the bar and one line under it.
  // "Entró" waits for its own figure and is left out when there is no rate to add it up.
  const income = savingsRow && savingsRow.currency === currency && savingsRow.income !== null ? Number(savingsRow.income) : null;
  const incomeApprox = savingsRow?.converted === true ? '≈ ' : '';
  const phoneBlock = (
    <div className="md:hidden flex flex-col gap-3.5">
      {/* Side by side while both fit; "Entró" goes under "Salió" otherwise, never off the screen. */}
      <div data-testid="home-month-figures" className="flex flex-wrap gap-x-8 gap-y-3">
        <div data-testid="home-month-out" data-month-figure className="grow basis-[calc(50%-1rem)] flex flex-col gap-1">
          <span className="small text-ink-2">{t('monthOut')}</span>
          <span className="flex items-baseline gap-1 text-ink">
            {approx ? (
              <span aria-label={t('approximate')} className="money-l text-ink-2">≈</span>
            ) : null}
            <Money value={totals.current} currency={currency} size="l" />
          </span>
        </div>
        {incomeLoading ? (
          <div className="flex flex-col gap-1">
            <Skeleton variant="line" className="w-12" />
            <Skeleton variant="line" className="w-28" />
          </div>
        ) : income !== null ? (
          <div data-testid="home-month-in" data-month-figure data-value={income} className="grow basis-[calc(50%-1rem)] flex flex-col gap-1">
            <span className="small text-ink-2">{t('monthIn')}</span>
            <span className="flex items-baseline gap-1 text-ink">
              {incomeApprox ? (
                <span aria-label={t('approximate')} className="money-l text-ink-2">≈</span>
              ) : null}
              <Money value={income} currency={currency} size="l" />
            </span>
          </div>
        ) : null}
      </div>
      {distribution.excluded.length > 0 ? (
        <span className="caption text-pending font-medium">{t('onlyCurrencySpend', { currency })}</span>
      ) : null}
      {pace ? (
        <div className="flex flex-col gap-2">
          {paceTrack('home-month-pace')}
          <p
            data-testid="home-month-pace-at"
            data-passed={pace.passedWholeMonth ? 'true' : 'false'}
            className="caption text-ink-2 tabular-nums"
          >
            {pace.passedWholeMonth
              ? t('pacePassed', { month: prevMonthName, amount: money(totals.previousFull) })
              : t('paceSoFar', { month: prevMonthName, amount: money(totals.previous) })}
          </p>
        </div>
      ) : null}
    </div>
  );

  // Spending in the other currency and no rate yet: wait with the total, not "Solo gastos en DOP".
  const rateWait = waitingForRate(totals.excluded.length > 0, Boolean(preferredRate?.rate), rateUnavailable);

  if (isLoading || rateWait) {
    return (
      <div data-testid="home-month" className="py-5 border-b border-line md:border-b-0 md:py-0 flex flex-col gap-3.5">
        <Skeleton variant="line" className="w-40" />
        <Skeleton variant="line" className="w-full h-2" />
        <Skeleton variant="tile" />
      </div>
    );
  }

  if (isError) {
    return (
      <section aria-labelledby={headingId} data-testid="home-month" className="py-5 border-b border-line md:border-b-0 md:py-0 flex flex-col gap-3">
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
      className="py-5 border-b border-line md:border-b-0 md:py-0 flex flex-col gap-3.5"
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

      {phoneBlock}

      {/* From here on, tablet and desktop. */}
      {distribution.items.length === 0 ? (
        <div className="hidden md:flex flex-col gap-3.5">
          {pace ? (
            <div className="hidden md:flex flex-col gap-3.5">
              <div className="flex flex-col gap-1">
                <span className="small text-ink-2">{t('spentLabel')}</span>
                <Money value={0} currency={currency} size="hero-sub" />
              </div>
              {paceBlock}
            </div>
          ) : null}
          {distribution.excluded.length > 0 ? (
            <p className="caption text-pending font-medium">{t('onlyCurrencySpend', { currency })}</p>
          ) : null}
          <EmptyState
            icon={<PieChart size={22} strokeWidth={2} />}
            title={t('breakdownEmptyTitle')}
            description={t('breakdownEmptyBody')}
          />
        </div>
      ) : (
        <>
          {/* The month's protagonist figure: the whole of the bar below. */}
          <div data-testid="month-spent" className="hidden md:flex flex-col gap-1">
            <span className="small text-ink-2">{t('spentLabel')}</span>
            <span className="flex items-baseline gap-1.5 text-ink">
              {approx ? (
                <span aria-label={t('approximate')} className="money-hero-sub text-ink-2">≈</span>
              ) : null}
              <Money value={totals.current} currency={currency} size="hero-sub" />
            </span>
            {/* Only a real saving against the same point of last month; no badge, no "−". */}
            {totals.savingsDeltaPct !== null && totals.savingsDeltaPct > 0 ? (
              <span
                data-testid="month-saving"
                data-percent={totals.savingsDeltaPct}
                className="small text-credit font-medium tabular-nums"
              >
                {t('lessThanLastMonth', { percent: totals.savingsDeltaPct, date: prevSameDayLabel })}
              </span>
            ) : null}
            {distribution.excluded.length > 0 ? (
              <span className="caption text-pending font-medium">{t('onlyCurrencySpend', { currency })}</span>
            ) : null}
          </div>

          {paceBlock}

          {/* Two bars in a row read as one: on tablet and desktop the second one is named. */}
          {pace ? (
            <span className="hidden md:block label text-ink-2 pt-3 border-t border-line">
              {t('byCategory')}
            </span>
          ) : null}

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
