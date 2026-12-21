'use client';

import { useLocale, useTranslations } from 'next-intl';
import { monthName } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { AchievementBadge, Skeleton, TOUCH_AREA, formatMoney, type CurrencyCode } from '@/components/atoms';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import { favorAmounts, usageIsApprox } from '@/lib/card-payment';
import type { CardSummaryRow } from '@/lib/credit-card';
import type { Account } from '@/types';
import type { CreditUsageTone } from './account-carousel';
import type { AccountDetailMetrics } from './account-detail';
import { NextPaymentBlock } from './NextPaymentBlock';
import { LedgerLensRow } from './LedgerLensRow';

const BAR_CLASSES: Record<CreditUsageTone, string> = {
  credit: 'bg-credit',
  pending: 'bg-pending',
  debit: 'bg-debit',
};

const TEXT_CLASSES: Record<CreditUsageTone, string> = {
  credit: 'text-credit',
  pending: 'text-pending',
  debit: 'text-debit',
};

// The link is small text; TOUCH_AREA gives it a 44 px target on touch screens.
const LINK_CLASSES = `${TOUCH_AREA} relative small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer shrink-0 rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`;

/** Blocks after the first one sit under a hairline. */
const BLOCK = 'flex flex-col gap-1.5 border-t border-line pt-3 pb-3.5';

export interface CreditCardPanelProps {
  card: Account;
  /** The dollar side of a dual card, or null. */
  secondary: Account | null;
  summary: CardSummaryRow | null;
  /** Null while the month's metrics load. */
  metrics: AccountDetailMetrics | null;
  /** The dollar side's spending this month (dual cards), or null. */
  secondarySpend: number | null;
}

/**
 * Cuentas, component 1: the panel of a credit card. What to pay and by when leads; the limit
 * use and the month's spending follow and never compete. Mounted per card (keyed by its id), so
 * switching cards shows the new figures at once: only a change on the same card animates.
 */
export function CreditCardPanel({ card, secondary, summary, metrics, secondarySpend }: CreditCardPanelProps) {
  const t = useTranslations('accounts');
  const locale = useLocale() as Locale;
  const openModal = useModalStore((s) => s.openModal);
  const currencies = { primary: card.currency, secondary: secondary?.currency ?? null };
  const money = (value: number, currency: string) => formatMoney(value, { currency: currency as CurrencyCode });
  const favor = favorAmounts(summary, currencies);
  const approx = usageIsApprox(summary) ? '≈ ' : '';

  const favorLines = favor.map((f) => (
    <div key={f.currency} className="flex items-baseline justify-between gap-3">
      <span className="small text-ink-2">{t('summary.favor')}</span>
      <span className="small font-semibold tabular-nums text-credit" data-testid={`credit-favor-${f.currency}`}>
        {money(f.amount, f.currency)}
      </span>
    </div>
  ));

  const usage = !metrics ? (
    <div className={BLOCK}>
      <Skeleton variant="line" className="w-full" />
      <Skeleton variant="line" className="w-3/5" />
    </div>
  ) : metrics.isCreditCard && metrics.creditUsed > metrics.creditLimit ? (
    // Over the limit (Cuentas critique point 2, 2026-12-21): said once, in amber like the card's
    // own chip, never as a red «100%». The dark part of the bar is the limit, the amber end what
    // went past it, the same reading as Inicio's month bar.
    <div className={BLOCK} data-testid="credit-usage" data-over="true">
      <div className="flex items-baseline justify-between gap-3">
        <span className="small text-ink-2">{t('summary.limitUse')}</span>
        <span className="small font-semibold text-pending" data-testid="credit-over-limit">
          {t('summary.overLimit')}
        </span>
      </div>
      <div
        role="meter"
        aria-label={t('summary.limitUse')}
        aria-valuenow={100}
        aria-valuemin={0}
        aria-valuemax={100}
        data-testid="credit-over-meter"
        className="flex h-1.5 w-full overflow-hidden rounded-chip y2-track"
      >
        <div
          className="h-full bg-ink"
          style={{ width: `${(metrics.creditLimit / metrics.creditUsed) * 100}%` }}
        />
        <div className="h-full flex-1 bg-pending" data-testid="credit-over-segment" />
      </div>
      <span className="small text-ink-2 tabular-nums" data-testid="credit-used-of">
        {t.rich('summary.owedOverLimit', {
          approx,
          used: money(metrics.creditUsed, card.currency),
          limit: money(metrics.creditLimit, card.currency),
          strong: (chunks) => <strong className="font-semibold text-ink">{chunks}</strong>,
        })}
      </span>
      {favorLines}
    </div>
  ) : metrics.isCreditCard ? (
    <div className={BLOCK} data-testid="credit-usage">
      <div className="flex items-baseline justify-between gap-3">
        <span className="small text-ink-2">{t('summary.limitUse')}</span>
        <span className={cn('small font-semibold tabular-nums', TEXT_CLASSES[metrics.creditTone])}>
          {approx}
          {metrics.creditPercent}%
        </span>
      </div>
      <div
        role="meter"
        aria-label={t('summary.limitUse')}
        aria-valuenow={metrics.creditPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-full overflow-hidden rounded-chip y2-track"
      >
        {/* Animates only a change on this card: the panel remounts when the card changes. */}
        <div
          className={cn('h-full rounded-chip transition-[width] duration-250', BAR_CLASSES[metrics.creditTone])}
          style={{ width: `${metrics.creditPercent}%` }}
        />
      </div>
      <span className="small text-ink-2 tabular-nums" data-testid="credit-used-of">
        {t.rich('summary.usedOf', {
          approx,
          used: money(metrics.creditUsed, card.currency),
          limit: money(metrics.creditLimit, card.currency),
          strong: (chunks) => <strong className="font-semibold text-ink">{chunks}</strong>,
        })}
      </span>
      {favorLines}
    </div>
  ) : (
    <div className={BLOCK} data-testid="credit-no-limit">
      <div className="flex items-baseline justify-between gap-3">
        <span className="small text-ink-2">{t('summary.limit')}</span>
        <button
          type="button"
          className={LINK_CLASSES}
          onClick={() => openModal('account', { accountId: card.id })}
        >
          {t('summary.noteLimit')}
        </button>
      </div>
      <span className="small text-ink">{t('summary.noLimit')}</span>
      {favorLines}
    </div>
  );

  const spend = metrics ? (
    // The row's own 4 px padding replaces 4 px of the block's, so the text stays where it was and
    // the tallest panel (a dual card) still fits the 380 px frame.
    <div className={cn(BLOCK, 'pt-2 pb-2.5 @container')} data-testid="credit-month-spend">
      {/* A door to the month's purchases, like the ledger rows (component 2b). */}
      <LedgerLensRow
        lens="expense"
        testId="credit-month-spend-row"
        label={t('summary.spend', { month: monthName(metrics.monthIndex, locale) })}
        shortLabel={t('ledger.spendShort')}
        valueText={money(metrics.monthSpend, card.currency)}
        extra={
          <>
            {metrics.savingsDeltaPct !== null && metrics.savingsDeltaPct > 0 ? (
              <AchievementBadge
                className="shrink-0"
                label={
                  <>
                    <span className="@max-[300px]:hidden">
                      {t('summary.vsMonth', {
                        percent: metrics.savingsDeltaPct,
                        month: monthName(metrics.prevMonthIndex, locale),
                      })}
                    </span>
                    <span className="hidden @max-[300px]:inline">
                      {t('ledger.vsShort', { percent: metrics.savingsDeltaPct })}
                    </span>
                  </>
                }
              />
            ) : null}
            {card.include_in_net_worth === false ? (
              <span className="shrink-0 rounded-chip border border-line bg-surface-sunk px-2 py-0.5 caption text-ink-2">
                {t('outsideCapital')}
              </span>
            ) : null}
          </>
        }
      >
        <span className="flex flex-col items-end">
          <span className="small font-semibold tabular-nums text-ink whitespace-nowrap">{money(metrics.monthSpend, card.currency)}</span>
          {secondary && secondarySpend !== null ? (
            <span className="small font-semibold tabular-nums text-ink whitespace-nowrap">
              {money(secondarySpend, secondary.currency)}
            </span>
          ) : null}
        </span>
      </LedgerLensRow>
    </div>
  ) : (
    // Same height as the row it waits for, so nothing below it moves when the month arrives.
    <div className={cn(BLOCK, 'pt-2 pb-2.5')} data-testid="credit-month-spend-loading">
      <div className="grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-1">
        <Skeleton variant="line" className="w-2/5" />
        <span className="flex flex-col items-end gap-1">
          <Skeleton variant="line" className="w-20" />
          {secondary ? <Skeleton variant="line" className="w-16" /> : null}
        </span>
      </div>
    </div>
  );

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
            if (id) openModal('transaction', { transactionId: id, accountId: card.id, forceEditMode: true });
          }}
        >
          {t('summary.review')}
        </button>
      </div>
    ) : null;

  return (
    <>
      <NextPaymentBlock card={card} summary={summary} secondaryCurrency={secondary?.currency ?? null} />
      {usage}
      {spend}
      {categorize}
    </>
  );
}
