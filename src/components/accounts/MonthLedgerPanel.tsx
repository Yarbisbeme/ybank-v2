'use client';

import { useLocale, useTranslations } from 'next-intl';
import { monthName, shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import {
  AchievementBadge,
  Button,
  ChangedValue,
  Skeleton,
  formatMoney,
  type CurrencyCode,
} from '@/components/atoms';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import { TOUCH_AREA } from '@/components/atoms';
import { monthLedgerView, type MonthLedgerRow } from '@/lib/month-ledger';
import type { Account } from '@/types';
import type { AccountDetailMetrics } from './account-detail';
import { LedgerLensRow } from './LedgerLensRow';

// The link is small text; TOUCH_AREA gives it a 44 px target on touch screens.
const LINK_CLASSES = `${TOUCH_AREA} relative small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer shrink-0 rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`;

/** The first block leads; the ones after it sit under a hairline (as in the credit panel). */
const LEAD = 'flex flex-col gap-1.5 pb-4';
const BLOCK = 'flex flex-col gap-1.5 border-t border-line pt-3 pb-3.5';
const FIGURE = 'body-strong tabular-nums text-right whitespace-nowrap text-ink';

export interface MonthLedgerPanelProps {
  account: Account;
  /** account_month_metrics for this month, or null when there is no row. */
  row: MonthLedgerRow | null;
  metrics: AccountDetailMetrics | null;
  status: 'loading' | 'error' | 'ready';
  onRetry: () => void;
}

/**
 * Cuentas, component 2: the month of a savings, checking or cash account, as a ledger. How much the
 * balance went up or down leads; income, spending and transfers between your own accounts follow,
 * so a transfer into savings never reads as income. Mounted per account (keyed by its id): only a
 * change on the same account animates a figure.
 */
export function MonthLedgerPanel({ account, row, metrics, status, onRetry }: MonthLedgerPanelProps) {
  const t = useTranslations('accounts');
  const locale = useLocale() as Locale;
  const openModal = useModalStore((s) => s.openModal);
  const currency = account.currency as CurrencyCode;
  const money = (value: number) => formatMoney(Math.abs(value), { currency });
  const signed = (value: number) =>
    value > 0 ? `+ ${money(value)}` : value < 0 ? `− ${money(value)}` : money(0);

  if (status === 'loading' || (status === 'ready' && !metrics)) {
    return (
      <div aria-busy="true" className="flex flex-col">
        <div className={LEAD}>
          <Skeleton variant="line" className="w-20" label={t('summary.loading')} />
          <Skeleton variant="tile" className="h-8 w-52" />
          <Skeleton variant="line" className="w-40" />
        </div>
        <div className={BLOCK}>
          <Skeleton variant="line" className="w-full" />
          <Skeleton variant="line" className="w-full" />
          <Skeleton variant="line" className="w-3/5" />
        </div>
      </div>
    );
  }

  const monthIndex = metrics?.monthIndex ?? new Date().getMonth();
  const month = monthName(monthIndex, locale);
  const monthLabel = month.charAt(0).toUpperCase() + month.slice(1);
  const outsideCapital =
    account.include_in_net_worth === false ? (
      <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 caption text-ink-2">
        {t('outsideCapital')}
      </span>
    ) : null;
  const head = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="label text-ink-2">{monthLabel}</span>
      {outsideCapital}
    </div>
  );

  if (status === 'error') {
    return (
      <div className={LEAD} data-testid="month-ledger-error">
        {head}
        <div className="flex items-center justify-between gap-3">
          <span className="body text-ink">{t('ledger.loadError')}</span>
          <Button variant="ghost" size="sm" onClick={onRetry}>
            {t('ledger.retry')}
          </Button>
        </div>
      </div>
    );
  }

  const view = monthLedgerView(row);

  if (view.kind === 'empty') {
    const last = metrics?.lastTransaction?.date;
    if (!last) {
      // Never used (audit C1): the month at zero, which is true, in quiet ink. The invitation to
      // record a first movement lives once, in the list below, not twice on the same screen.
      return (
        <div className="flex flex-col" data-testid="month-ledger-zero">
          <div className={LEAD}>
            {head}
            <span
              data-testid="month-ledger-net"
              data-direction="flat"
              className="money-card tabular-nums whitespace-nowrap mt-1 text-ink-3"
            >
              {money(0)}
            </span>
            <p className="small text-ink-2">{t('ledger.flat')}</p>
          </div>
          <div className={cn(BLOCK, 'pb-0')}>
            <div className="flex flex-col gap-0.5">
              {(
                [
                  ['income', t('ledger.income')],
                  ['expense', t('ledger.spend')],
                ] as const
              ).map(([lens, label]) => (
                <div
                  key={lens}
                  data-testid={`month-ledger-row-${lens}`}
                  className="grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-1"
                >
                  <span className="small text-ink-2">{label}</span>
                  <span
                    data-testid={lens === 'income' ? 'month-ledger-income' : 'month-ledger-spend'}
                    className="body-strong tabular-nums text-right whitespace-nowrap text-ink-3"
                  >
                    {money(0)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className={LEAD} data-testid="month-ledger-empty" data-last-date={last}>
        {head}
        <p className="title text-ink mt-1">{t('ledger.emptyTitle')}</p>
        <p className="small text-ink-2">{t('ledger.emptyBodyLast', { date: shortDate(last, locale) })}</p>
      </div>
    );
  }

  const prevMonth = metrics ? monthName(metrics.prevMonthIndex, locale) : '';
  const categorize =
    metrics && metrics.uncategorizedCount > 0 && metrics.firstUncategorizedId ? (
      <div className="mt-auto flex min-h-9 items-center justify-between gap-3 border-t border-line pt-2">
        <span className="body-strong text-ink">
          {t('summary.categorize', { count: metrics.uncategorizedCount })}
        </span>
        <button
          type="button"
          className={LINK_CLASSES}
          onClick={() => {
            const id = metrics.firstUncategorizedId;
            if (id) openModal('transaction', { transactionId: id, accountId: account.id, forceEditMode: true });
          }}
        >
          {t('summary.review')}
        </button>
      </div>
    ) : null;

  return (
    <>
      <div className={LEAD} data-testid="month-ledger">
        {head}
        <span
          data-testid="month-ledger-net"
          data-direction={view.direction}
          className={cn(
            'money-card tabular-nums whitespace-nowrap mt-1',
            view.direction === 'up' ? 'text-credit' : 'text-ink',
          )}
        >
          <ChangedValue value={view.net}>{signed(view.net)}</ChangedValue>
        </span>
        <p className="small text-ink-2">{t(`ledger.${view.direction}`)}</p>
      </div>

      <div className={cn(BLOCK, !categorize && 'pb-0')}>
        {/* Each row is a door to its movements (component 2b). @container: a narrow panel shows
            short labels instead of cutting them or making a row taller. */}
        <div className="@container flex flex-col gap-0.5">
          <LedgerLensRow
            lens="income"
            testId="month-ledger-row-income"
            label={t('ledger.income')}
            valueText={signed(view.income)}
          >
            <span data-testid="month-ledger-income" className={FIGURE}>
              <ChangedValue value={view.income}>{signed(view.income)}</ChangedValue>
            </span>
          </LedgerLensRow>

          <LedgerLensRow
            lens="expense"
            testId="month-ledger-row-expense"
            label={t('ledger.spend')}
            valueText={signed(-view.spend)}
            extra={
              view.spendDeltaPct !== null ? (
                <AchievementBadge
                  className="shrink-0"
                  data-testid="month-ledger-spend-delta"
                  data-percent={view.spendDeltaPct}
                  label={
                    <>
                      <span className="@max-[300px]:hidden">
                        {t('summary.vsMonth', { percent: view.spendDeltaPct, month: prevMonth })}
                      </span>
                      <span className="hidden @max-[300px]:inline">
                        {t('ledger.vsShort', { percent: view.spendDeltaPct })}
                      </span>
                    </>
                  }
                />
              ) : null
            }
          >
            <span data-testid="month-ledger-spend" className={FIGURE}>
              <ChangedValue value={view.spend}>{signed(-view.spend)}</ChangedValue>
            </span>
          </LedgerLensRow>

          {view.transfers !== null ? (
            <LedgerLensRow
              lens="transfer"
              testId="month-ledger-row-transfer"
              label={t('ledger.transfers')}
              shortLabel={t('ledger.transfersShort')}
              valueText={signed(view.transfers)}
            >
              <span data-testid="month-ledger-transfers" className={FIGURE}>
                <ChangedValue value={view.transfers}>{signed(view.transfers)}</ChangedValue>
              </span>
            </LedgerLensRow>
          ) : null}
        </div>
      </div>

      {categorize}
    </>
  );
}
