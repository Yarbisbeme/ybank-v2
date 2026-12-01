'use client';

import { useMemo } from 'react';
import { PieChart } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useDashboardSpending } from '@/hooks/useMetrics';
import { categoryBreakdown } from '@/lib/spending';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useYBankStore } from '@/store/useYBankStore';
import { Skeleton, formatMoney } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';

/** Monthly top-5 category spending with relative bar widths from TanStack query data. */
export default function MonthlyCategoryBreakdown() {
  const { currency, preferredRate } = useYBankStore();
  const t = useTranslations('home');
  const locale = useLocale();
  // Complete figures from Postgres (the table only holds one page of movements).
  const { data: spendingRows = [], isLoading, window: spendWindow } = useDashboardSpending();

  // The month in the app's language (no hard-coded month list).
  const monthName = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date());

  const breakdown = useMemo(() => {
    const sorted = categoryBreakdown(spendingRows, spendWindow.monthStart, {
      currency,
      // No rate: the other currency is left out, never added 1:1.
      rate: preferredRate?.rate ?? null,
    });

    const maxTotal = sorted[0]?.total || 1;
    return sorted.map((entry, idx) => ({
      ...entry,
      percent: Math.max(6, Math.round((entry.total / maxTotal) * 100)),
      isLead: idx === 0,
    }));
  }, [spendingRows, spendWindow.monthStart, currency, preferredRate]);

  if (isLoading) {
    return (
      <div className="rounded-panel border border-line bg-surface p-6 flex flex-col gap-4">
        <Skeleton variant="line" className="w-40" />
        <Skeleton variant="tile" />
        <Skeleton variant="tile" />
        <Skeleton variant="tile" />
      </div>
    );
  }

  const title = t('breakdownTitle', { month: monthName });

  return (
    <section
      aria-label={title}
      className="rounded-panel border border-line bg-surface p-5 sm:p-6 flex flex-col gap-4"
    >
      <h2 className="title text-ink">{title}</h2>

      {breakdown.length === 0 ? (
        <EmptyState
          icon={<PieChart size={22} strokeWidth={2} />}
          title={t('breakdownEmptyTitle')}
          description={t('breakdownEmptyBody')}
        />
      ) : (
        <div className="flex flex-col gap-3.5">
          {breakdown.map((item) => (
            <div key={item.name ?? '∅'} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3 small">
                {/* Category names are the person's data; "no category" is the app's words. */}
                <span className="text-ink truncate">{item.name ?? t('uncategorized')}</span>
                <span className="text-ink-2 tabular-nums shrink-0">
                  {formatMoney(item.total, { currency })}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-chip bg-surface-sunk">
                <div
                  className={cn(
                    'h-full rounded-chip transition-all duration-250',
                    item.isLead ? 'bg-ink' : 'bg-line-strong',
                  )}
                  style={{ width: `${item.percent}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
