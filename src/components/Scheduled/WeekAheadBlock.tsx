'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Repeat } from 'lucide-react';
import { Money, Reveal, type CurrencyCode } from '@/components/atoms';
import { resolveCardHex } from '@/components/organisms/y-card';
import { useAccounts } from '@/hooks/useCatalogs';
import { useSchedules, useTodayRd, useUpcomingScheduled } from '@/hooks/useSchedules';
import { WEEK_AHEAD_ROWS, weekAhead, type UpcomingRow } from '@/lib/schedules';
import { useFilterStore } from '@/store/useFilterStore';
import { useRuleText } from './useRuleText';

/**
 * «Esta semana viene» above the list in Movimientos: up to three dotted rows of what the rules will
 * do from tomorrow to a week out. They are not money yet, so no balance or total counts them.
 * The block opens its height when the dates arrive after the list was painted; on a screen that
 * already had them nothing moves.
 */
export function WeekAheadBlock() {
  const t = useTranslations('movements.scheduled');
  const today = useTodayRd();
  const { data: rules = [] } = useSchedules();
  const { data: rows = [] } = useUpcomingScheduled(today, rules.length > 0);
  const filter = useFilterStore();
  const coming = weekAhead(rows, today, {
    type: filter.type === 'income' || filter.type === 'expense' || filter.type === 'transfer' ? filter.type : null,
    accountId: filter.accountId,
    endDate: filter.endDate,
  });
  const shown = coming.slice(0, WEEK_AHEAD_ROWS);

  return (
    <Reveal open={shown.length > 0} testId="upcoming-reveal">
      <section
        data-testid="upcoming-block"
        aria-labelledby="upcoming-title"
        className="flex flex-col gap-2 pb-1"
      >
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex flex-col">
            <h2 id="upcoming-title" className="label text-ink">
              {t('weekAhead.title')}
            </h2>
            <span className="small text-ink-2">{t('weekAhead.notCounted')}</span>
          </div>
          <Link
            href="/transactions/scheduled"
            data-testid="upcoming-see-all"
            className="small text-ink-2 hover:text-ink underline-offset-4 hover:underline rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('weekAhead.seeAll', { count: rules.length })}
          </Link>
        </div>
        <ul className="flex flex-col gap-1.5">
          {shown.map((row) => (
            <UpcomingLine key={`${row.schedule_id}-${row.due_date}`} row={row} />
          ))}
        </ul>
      </section>
    </Reveal>
  );
}

function UpcomingLine({ row }: { row: UpcomingRow }) {
  const text = useRuleText();
  const { data: accounts = [] } = useAccounts();
  const account = accounts.find((a) => a.id === row.account_id);
  return (
    <li
      data-testid="upcoming-row"
      data-schedule-id={row.schedule_id}
      data-date={row.due_date}
      data-motion="none"
      className="flex min-h-12 items-center gap-3 rounded-tile border border-dashed border-line-strong px-3 py-2"
    >
      <span
        aria-hidden
        className="h-2.5 w-2.5 shrink-0 rounded-chip"
        style={{ backgroundColor: resolveCardHex(account?.color) }}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="body truncate text-ink-2">
          {text.name({ description: row.description ?? '', category_id: row.category_id, type: row.type })}
        </span>
        <span className="small flex items-center gap-1 text-ink-2">
          <Repeat size={12} strokeWidth={2} aria-hidden />
          {text.date(row.due_date)}
          {account ? ` · ${account.name}` : null}
        </span>
      </div>
      <Money
        value={row.amount}
        currency={row.currency as CurrencyCode}
        size="amount"
        tone="muted"
        sign={row.type === 'income' ? 'positive' : row.type === 'expense' ? 'negative' : 'none'}
      />
    </li>
  );
}
