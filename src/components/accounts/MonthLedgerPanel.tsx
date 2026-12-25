'use client';

import { useLocale, useTranslations } from 'next-intl';
import { revealMovements, useLedgerLens } from '@/hooks/useLedgerLens';
import type { LedgerLens } from '@/lib/ledger-lens';
import { monthName, shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import {
  AchievementBadge,
  Button,
  ChangedValue,
  Money,
  Skeleton,
  formatMoney,
  type CurrencyCode,
} from '@/components/atoms';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import { TOUCH_AREA } from '@/components/atoms';
import { monthLedgerView, type MonthLedgerRow } from '@/lib/month-ledger';
import { monthCompareShape, monthFlowShape } from '@/lib/month-flow';
import { MonthFlow } from '@/components/molecules/MonthFlow';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Account } from '@/types';
import type { AccountDetailMetrics } from './account-detail';
import { LedgerLensRow } from './LedgerLensRow';

// The link is small text; TOUCH_AREA gives it a 44 px target on touch screens.
const LINK_CLASSES = `${TOUCH_AREA} relative small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer shrink-0 rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`;

/** The first block leads; the ones after it sit under a hairline (as in the credit panel). */
const LEAD = 'flex flex-col gap-1.5 pb-4';
const BLOCK = 'flex flex-col gap-1.5 border-t border-line pt-3 pb-3.5';
const FIGURE = 'body-strong tabular-nums text-right whitespace-nowrap text-ink';

/**
 * Phones: "Salió" or "Entró" as a figure that is also the door to its movements, like a ledger
 * row (component 2b): tapping it filters Movimientos to that kind this month.
 */
function LensFigure({
  lens,
  label,
  value,
  currency,
  testId,
  align = 'start',
}: {
  lens: LedgerLens;
  label: string;
  value: number;
  currency: CurrencyCode;
  testId: string;
  /** "Salió" sits at the right, over the end of the bar that stands for it. */
  align?: 'start' | 'end';
}) {
  const t = useTranslations('accounts.ledger');
  const { lens: active, toggleLens } = useLedgerLens();
  const pressed = active === lens;
  return (
    <button
      type="button"
      data-testid={testId}
      data-lens={lens}
      data-value={value}
      data-month-figure
      aria-pressed={pressed}
      aria-label={t(pressed ? 'lensOff' : 'lensOn', { label, value: formatMoney(value, { currency }) })}
      onClick={() => {
        toggleLens(lens);
        if (!pressed) revealMovements();
      }}
      className={cn(
        '-mx-2.5 flex flex-col gap-1 rounded-control px-2.5 py-1.5',
        align === 'end' ? 'items-end text-right' : 'items-start text-left',
        'cursor-pointer transition-colors duration-150 hover:bg-ink/4 aria-pressed:bg-ink/7',
        'focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
      )}
    >
      <span className="small text-ink-2">{label}</span>
      <Money value={value} currency={currency} size="l" />
    </button>
  );
}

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
  const th = useTranslations('home');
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

  // Phones: the month as on Inicio (owner picked option A of the mockup on 2026-12-25). What came
  // in and what went out, each a door to its movements, over one bar that is what came in with
  // what went out at its right end; a swipe shows this month's spending next to all of last
  // month. Transfers keep their own row below, since a transfer between your accounts is neither.
  // Tablet and desktop keep the ledger as it was.
  const shortMonth = (index: number) =>
    new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'short' }).format(new Date(2000, index, 1));
  const prevSpend = Number(row?.prev_month_spend ?? 0);
  const compareShape = monthCompareShape(view.spend, prevSpend);
  const phoneMonth = (
    <div data-testid="month-ledger-phone" className="md:hidden flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="title text-ink">{monthLabel}</h3>
        {outsideCapital}
      </div>
      <MonthFlow
        testId="month-ledger"
        inFigure={<LensFigure lens="income" label={th('monthIn')} value={view.income} currency={currency} testId="month-ledger-in" />}
        outFigure={
          <LensFigure lens="expense" label={th('monthOut')} value={view.spend} currency={currency} testId="month-ledger-out" align="end" />
        }
        flow={monthFlowShape(view.income, view.spend)}
        flowLabel={th('monthFlowLabel', { income: money(view.income), spend: money(view.spend) })}
        compare={
          compareShape && metrics
            ? {
                shape: compareShape,
                currentMonth: shortMonth(metrics.monthIndex),
                previousMonth: shortMonth(metrics.prevMonthIndex),
                current: money(view.spend),
                previous: money(prevSpend),
                label: th('monthCompareLabel', {
                  month,
                  current: money(view.spend),
                  prevMonth,
                  previous: money(prevSpend),
                }),
              }
            : null
        }
        labels={{
          carousel: monthLabel,
          flow: th('monthViewFlow'),
          compare: th('monthViewCompare', { month, prevMonth }),
        }}
      />
    </div>
  );

  const transferWay = view.transfers === null || view.transfers === 0 ? 'both' : view.transfers < 0 ? 'out' : 'in';

  return (
    <>
      <div className={cn(LEAD, 'max-md:pb-3.5')} data-testid="month-ledger">
        <div className="max-md:hidden">{head}</div>
        <span
          data-testid="month-ledger-net"
          data-direction={view.direction}
          className={cn(
            'money-card tabular-nums whitespace-nowrap mt-1 max-md:hidden',
            view.direction === 'up' ? 'text-credit' : 'text-ink',
          )}
        >
          <ChangedValue value={view.net}>{signed(view.net)}</ChangedValue>
        </span>
        <p className="small text-ink-2 max-md:hidden">{t(`ledger.${view.direction}`)}</p>
        {phoneMonth}
      </div>

      {/* Phones show income and spending above, so this block holds only transfers there. */}
      <div className={cn(BLOCK, !categorize && 'pb-0', view.transfers === null && 'max-md:hidden')}>
        {/* Each row is a door to its movements (component 2b). @container: a narrow panel shows
            short labels instead of cutting them or making a row taller. */}
        <div className="@container flex flex-col gap-0.5">
          <LedgerLensRow
            lens="income"
            className="max-md:hidden"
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
            className="max-md:hidden"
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
            // The label says which way the money went (Cuentas critique point 3, 2026-12-21), so
            // the figure needs no sign: a «−» beside «Entró» read as money that came in and left.
            <LedgerLensRow
              lens="transfer"
              testId="month-ledger-row-transfer"
              direction={transferWay}
              label={t(transferWay === 'out' ? 'ledger.transfersOut' : transferWay === 'in' ? 'ledger.transfersIn' : 'ledger.transfers')}
              shortLabel={t(transferWay === 'out' ? 'ledger.transfersOutShort' : transferWay === 'in' ? 'ledger.transfersInShort' : 'ledger.transfersShort')}
              valueText={money(Math.abs(view.transfers))}
            >
              <span data-testid="month-ledger-transfers" data-direction={transferWay} className={FIGURE}>
                <ChangedValue value={view.transfers}>{money(Math.abs(view.transfers))}</ChangedValue>
              </span>
            </LedgerLensRow>
          ) : null}
        </div>
      </div>

      {categorize}
    </>
  );
}
