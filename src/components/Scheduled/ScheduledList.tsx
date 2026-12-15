'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Repeat } from 'lucide-react';
import { Button, Money, Skeleton, type CurrencyCode } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import { resolveCardHex } from '@/components/organisms/y-card';
import { useAccounts } from '@/hooks/useCatalogs';
import { useSchedules, useTodayRd, useUpcomingScheduled } from '@/hooks/useSchedules';
import { endOfMonth, groupRules, monthLeft, nextDates, type ScheduleRule } from '@/lib/schedules';
import { cn } from '@/lib/utils';
import { ScheduleSheet } from './ScheduleSheet';
import { useRuleText } from './useRuleText';

/**
 * Programados (docs/propuestas/movimientos-programados.md §2): every rule with its next date, what
 * is still to come this month, and the sheet of one rule. Rows never animate on arrival.
 */
export function ScheduledList() {
  const t = useTranslations('movements.scheduled');
  const today = useTodayRd();
  const rulesQuery = useSchedules();
  const upcomingQuery = useUpcomingScheduled(today);
  const text = useRuleText();
  // «Viene de» in a movement's detail opens its rule here (?regla=…), on the page and not over the detail.
  const searchParams = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(() => searchParams.get('regla'));

  const rules = rulesQuery.data ?? [];
  const rows = upcomingQuery.data ?? [];
  const next = nextDates(rows, today);
  const groups = groupRules(rules);
  const left = monthLeft(rows, today);
  const open = rules.find((r) => r.id === openId) ?? null;
  const failed = rulesQuery.isError || upcomingQuery.isError;
  const loading = rulesQuery.isPending || (rules.length > 0 && upcomingQuery.isPending);

  return (
    <div data-testid="scheduled-page" className="flex flex-1 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Link
          href="/transactions"
          data-testid="scheduled-back"
          className="inline-flex min-h-11 w-fit items-center gap-1 small text-ink-2 hover:text-ink"
        >
          <ChevronLeft size={16} strokeWidth={2} aria-hidden />
          {t('back')}
        </Link>
        <h1 className="title-l text-ink">{t('title')}</h1>
      </div>

      {failed ? (
        <EmptyState
          tone="error"
          title={t('loadFailed')}
          action={
            <Button
              variant="secondary"
              size="sm"
              data-testid="scheduled-retry"
              onClick={() => {
                void rulesQuery.refetch();
                void upcomingQuery.refetch();
              }}
            >
              {t('retry')}
            </Button>
          }
        />
      ) : loading ? (
        // The skeleton has the page's shape: a summary and two groups of rows.
        <div className="flex flex-col gap-4" aria-busy>
          <Skeleton variant="tile" />
          <Skeleton variant="panel" />
        </div>
      ) : rules.length === 0 ? (
        <div data-testid="scheduled-empty">
          <EmptyState
            icon={<Repeat size={20} strokeWidth={2} aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyBody')}
          />
        </div>
      ) : (
        <>
          <section
            data-testid="scheduled-summary"
            aria-labelledby="scheduled-summary-title"
            className="flex flex-col gap-2 rounded-panel border border-line p-4"
          >
            <h2 id="scheduled-summary-title" className="label text-ink-2">
              {t('summary', { date: text.date(endOfMonth(today)) })}
            </h2>
            {left.length === 0 ? (
              <p className="body text-ink-2">{t('nothingLeft')}</p>
            ) : (
              <dl className="flex flex-col gap-1.5">
                {left.map((line) => (
                  <div key={line.currency} data-currency={line.currency} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                    <div className="flex items-baseline gap-2">
                      <dt className="small text-ink-2">{t('income')}</dt>
                      <dd data-testid="scheduled-summary-income">
                        <Money value={line.income} currency={line.currency as CurrencyCode} size="l" tone="income" />
                      </dd>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <dt className="small text-ink-2">{t('expense')}</dt>
                      <dd data-testid="scheduled-summary-expense">
                        <Money value={line.expense} currency={line.currency as CurrencyCode} size="l" />
                      </dd>
                    </div>
                  </div>
                ))}
              </dl>
            )}
          </section>

          {(['ask', 'auto'] as const).map((mode) =>
            groups[mode].length === 0 ? null : (
              <section key={mode} aria-labelledby={`scheduled-${mode}`} data-group={mode} className="flex flex-col gap-2">
                <h2 id={`scheduled-${mode}`} className="label text-ink-2">
                  {t(`groups.${mode}`)}
                </h2>
                <ul className="flex flex-col divide-y divide-line rounded-panel border border-line">
                  {groups[mode].map((rule) => (
                    <RuleRow key={rule.id} rule={rule} next={next.get(rule.id) ?? null} onOpen={() => setOpenId(rule.id)} />
                  ))}
                </ul>
              </section>
            ),
          )}
        </>
      )}

      <ScheduleSheet rule={open} onClose={() => setOpenId(null)} onEnded={() => setOpenId(null)} />
    </div>
  );
}

function RuleRow({ rule, next, onOpen }: { rule: ScheduleRule; next: string | null; onOpen: () => void }) {
  const t = useTranslations('movements.scheduled');
  const tm = useTranslations('movements');
  const text = useRuleText();
  const { data: accounts = [] } = useAccounts();
  const account = accounts.find((a) => a.id === rule.account_id);
  const paused = rule.paused_at !== null;
  return (
    <li>
      <button
        type="button"
        data-testid="scheduled-row"
        data-schedule-id={rule.id}
        data-state={paused ? 'paused' : 'active'}
        data-motion="none"
        onClick={onOpen}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-surface-sunk cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2"
      >
        <span
          aria-hidden
          className={cn('h-2.5 w-2.5 shrink-0 rounded-chip', paused && 'opacity-40')}
          style={{ backgroundColor: resolveCardHex(account?.color) }}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('body truncate', paused ? 'text-ink-2' : 'text-ink')}>{text.name(rule)}</span>
          <span className="small truncate text-ink-2">
            {text.repeat(rule)}
            {rule.items.length > 0 ? (
              <span data-testid="scheduled-row-parts" data-count={rule.items.length}>
                {' · '}
                {tm('items', { count: rule.items.length })}
              </span>
            ) : null}
            {' · '}
            {paused
              ? rule.pause_reason === 'account_archived'
                ? t('pausedArchived')
                : t('paused')
              : next
                ? t('next', { date: text.date(next) })
                : t('noNext')}
          </span>
        </span>
        <Money
          value={rule.amount}
          currency={(account?.currency ?? 'DOP') as CurrencyCode}
          size="amount"
          tone={paused ? 'muted' : rule.type === 'income' ? 'income' : 'default'}
          sign={rule.type === 'income' ? 'positive' : rule.type === 'expense' ? 'negative' : 'none'}
        />
        <ChevronRight size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
      </button>
    </li>
  );
}
