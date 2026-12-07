'use client';

import { useEffect, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Account } from '@/types';
import { useAccounts } from '@/hooks/useCatalogs';
import { useDashboardSpending } from '@/hooks/useMetrics';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { monthSpendTotals } from '@/lib/spending';
import {
  combineTotals,
  netWorthEntries,
  partitionNetWorthAccounts,
} from '@/lib/currency-totals';
import { useYBankStore } from '@/store/useYBankStore';
import { useCurrencyPreference } from '@/hooks/useCurrencyPreference';
import {
  AchievementBadge,
  Button,
  Money,
  Skeleton,
  YMark,
  formatMoney,
  type CurrencyCode,
} from '@/components/atoms';
import { Segmented } from '@/components/molecules';

/** Protagonist balance panel: soft toggle, concise USD rate context, and single-row month spend. */
export default function HeroBalance() {
  const { preferredRate, isCalculatingRate, updateRateContext } = useYBankStore();
  // Currency is configured in Ajustes -> Moneda and shared across Inicio.
  const { currency } = useCurrencyPreference();
  const [includeCredit, setIncludeCredit] = useState(false);
  const tr = useTranslations('home');
  const locale = useLocale() as Locale;
  const debtOptions: { value: 'without' | 'with'; label: string }[] = [
    { value: 'without', label: tr('withoutDebts') },
    { value: 'with', label: tr('withDebts') },
  ];

  const {
    data: accounts = [],
    isLoading: isLoadingAccs,
    isError: isAccsError,
    refetch: refetchAccs,
  } = useAccounts();
  // Complete figures from Postgres (the table only holds one page of movements).
  const {
    data: spendingRows = [],
    isLoading: isLoadingTx,
    isError: isTxError,
    refetch: refetchTx,
    window: spendWindow,
  } = useDashboardSpending();

  const { included: capitalAccounts, excluded: excludedAccounts } = useMemo(
    () => partitionNetWorthAccounts(accounts),
    [accounts],
  );

  useEffect(() => {
    if (isLoadingAccs || accounts.length === 0) {
      return;
    }

    const pool = capitalAccounts.length > 0 ? capitalAccounts : accounts;
    const focusAccount =
      pool.find(
        (a: Account) => a.id === useYBankStore.getState().preferredAccountId,
      ) ||
      pool.find((a: Account) => a.type !== 'credit_card') ||
      pool[0];

    const institutionId = focusAccount?.institution_id;

    if (
      institutionId &&
      preferredRate?.institutionName !== focusAccount?.institution?.name
    ) {
      updateRateContext(institutionId);
    }
  }, [accounts, capitalAccounts, isLoadingAccs, preferredRate, updateRateContext]);

  // Converted only with a real rate, never 1:1; debts subtract, money in favour does not.
  const {
    total,
    includedVisibleCount,
    excludedVisibleCount,
  } = useMemo(
    () => ({
      total: combineTotals(netWorthEntries(accounts, includeCredit), currency, preferredRate?.rate ?? null),
      includedVisibleCount: capitalAccounts.filter((a: Account) => !a.linked_card_id).length,
      excludedVisibleCount: excludedAccounts.filter((a: Account) => !a.linked_card_id).length,
    }),
    [accounts, capitalAccounts, excludedAccounts, currency, preferredRate, includeCredit],
  );

  const { monthExpenses, savingsDeltaPct, spendLeftOut, hasConvertedSpend } = useMemo(() => {
    const totals = monthSpendTotals(spendingRows, spendWindow, {
      currency,
      rate: preferredRate?.rate ?? null,
    });
    return {
      monthExpenses: totals.current,
      savingsDeltaPct: totals.savingsDeltaPct,
      spendLeftOut: totals.excluded,
      hasConvertedSpend: totals.hasConverted,
    };
  }, [spendingRows, spendWindow, currency, preferredRate]);

  const rawMonth = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date());
  const monthLabel = rawMonth ? rawMonth.charAt(0).toUpperCase() + rawMonth.slice(1) : rawMonth;

  if (isLoadingAccs || isLoadingTx) {
    return (
      <div className="py-2.5 pb-5 md:rounded-panel md:border md:border-line md:bg-surface md:p-6 flex flex-col gap-4 h-full">
        <Skeleton variant="line" className="w-40" label={tr('loadingBalance')} />
        <Skeleton variant="tile" className="h-14" />
        <Skeleton variant="line" className="w-56" />
      </div>
    );
  }

  if (isAccsError || isTxError) {
    return (
      <section
        aria-label={tr('balanceRegion')}
        className="py-2.5 pb-5 md:rounded-panel md:border md:border-line md:bg-surface md:p-6 flex flex-col justify-between gap-3 h-full"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="small md:body text-ink-2">
            {includeCredit ? tr('net') : tr('total')}
          </span>
          <Segmented<'without' | 'with'>
            aria-label={tr('includeDebts')}
            size="sm"
            tone="surface"
            options={debtOptions}
            value={includeCredit ? 'with' : 'without'}
            onChange={(val) => setIncludeCredit(val === 'with')}
          />
        </div>
        <div
          role="alert"
          className="rounded-panel border border-line bg-surface px-4 py-3 flex items-center justify-between gap-3 small text-debit"
        >
          <span>{tr('errorBalance')}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void refetchAccs();
              void refetchTx();
            }}
          >
            {tr('retry')}
          </Button>
        </div>
      </section>
    );
  }

  const includedAmounts =
    total.kind === 'combined'
      ? total.included.map((o) => formatMoney(o.amount, { currency: o.currency as CurrencyCode })).join(tr('and'))
      : '';
  const numericRate = preferredRate?.rate;
  const hasNumericRate = typeof numericRate === 'number' && Number.isFinite(numericRate) && numericRate > 0;

  return (
    <section
      aria-label={tr('balanceRegion')}
      className="h-full flex flex-col justify-between gap-3.5 md:gap-5 py-2.5 pb-5 md:rounded-panel md:border md:border-line md:bg-surface md:p-6"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <span className="small md:body text-ink-2">
              {includeCredit ? tr('net') : tr('total')}
            </span>
            {isCalculatingRate ? (
              <YMark size={16} animation="loop" tone="action" />
            ) : null}
          </div>

          <Segmented<'without' | 'with'>
            aria-label={tr('includeDebts')}
            size="sm"
            tone="surface"
            options={debtOptions}
            value={includeCredit ? 'with' : 'without'}
            onChange={(val) => setIncludeCredit(val === 'with')}
          />
        </div>

        <div
          data-total-kind={total.kind}
          className="flex flex-col gap-1 mt-1"
        >
          {total.kind === 'separate' ? (
            // No rate: each currency apart, never added 1:1.
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              {total.totals.map((t, i) => (
                <Money
                  key={t.currency}
                  value={t.amount}
                  currency={t.currency as CurrencyCode}
                  size={i === 0 ? 'hero' : 'hero-sub'}
                  tone={t.amount < 0 ? 'debit' : 'default'}
                />
              ))}
            </div>
          ) : (
            <div className="flex items-baseline gap-2">
              {total.kind === 'combined' ? (
                <span aria-label={tr('approximate')} className="money-hero-sub text-ink-2">≈</span>
              ) : null}
              <Money
                value={total.total}
                currency={total.currency as CurrencyCode}
                size="hero"
                tone={total.total < 0 ? 'debit' : 'default'}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={
                total.kind === 'separate'
                  ? 'small md:body text-pending font-medium tabular-nums'
                  : 'small md:body text-ink-2 tabular-nums'
              }
            >
              {total.kind === 'combined'
                ? hasNumericRate
                  ? tr('includes', {
                      amounts: includedAmounts,
                      rate: numericRate.toFixed(2),
                    })
                  : tr('includesNoRate', { amounts: includedAmounts })
                : total.kind === 'separate'
                  ? tr('noRate')
                  : tr('accountsCount', { count: includedVisibleCount })}
            </span>
            {excludedVisibleCount > 0 ? (
              <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2 tabular-nums">
                {tr('outsideCapital', { count: excludedVisibleCount })}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
            <span className="small text-ink-2">{monthLabel}</span>
            <span className="font-display font-bold text-[15px] text-ink tabular-nums whitespace-nowrap">
              {monthExpenses > 0
                ? `${hasConvertedSpend ? '≈ ' : ''}${formatMoney(-monthExpenses, { currency })}`
                : formatMoney(0, { currency })}
            </span>
          </div>
          {savingsDeltaPct !== null && savingsDeltaPct > 0 ? (
            <AchievementBadge label={tr('savingsBadge', { percent: savingsDeltaPct })} />
          ) : null}
        </div>
        {spendLeftOut.length > 0 ? (
          <span className="nav text-pending font-medium">
            {tr('spendLeftOut', { currencies: spendLeftOut.join(tr('and')) })}
          </span>
        ) : null}
      </div>
    </section>
  );
}
