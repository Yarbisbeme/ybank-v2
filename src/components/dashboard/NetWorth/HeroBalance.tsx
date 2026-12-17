'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account } from '@/types';
import { useAccounts } from '@/hooks/useCatalogs';
import {
  combineTotals,
  netWorthEntries,
  partitionNetWorthAccounts,
  typeEntries,
  waitingForRate,
  type CombinedTotal,
} from '@/lib/currency-totals';
import { useYBankStore } from '@/store/useYBankStore';
import { useCurrencyPreference } from '@/hooks/useCurrencyPreference';
import {
  Button,
  Money,
  Skeleton,
  formatMoney,
  type CurrencyCode,
} from '@/components/atoms';
import { Segmented } from '@/components/molecules';

/** One group's amount under the total: approximate when converted, each currency apart without a rate. */
function groupAmount(total: CombinedTotal): string {
  if (total.kind === 'separate') {
    return total.totals
      .map((t) => formatMoney(t.amount, { currency: t.currency as CurrencyCode }))
      .join(' + ');
  }
  const amount = formatMoney(total.total, { currency: total.currency as CurrencyCode });
  return total.kind === 'combined' ? `≈ ${amount}` : amount;
}

/** Protagonist balance panel: only what you have (the month's spending lives in "En qué se fue"). */
export default function HeroBalance() {
  const { preferredRate, rateUnavailable, updateRateContext } = useYBankStore();
  // Currency is configured in Ajustes -> Moneda and shared across Inicio.
  const { currency } = useCurrencyPreference();
  const [includeCredit, setIncludeCredit] = useState(false);
  const tr = useTranslations('home');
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
  const { included: capitalAccounts } = useMemo(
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
  // "N cuentas" names what the total covers; accounts the person left out are not repeated here.
  // Under it on desktop, how much of it sits in each group (amounts, not account counts).
  const { total, includedVisibleCount, savingsTotal, checkingCashTotal } = useMemo(() => {
    const visible = capitalAccounts.filter((a: Account) => !a.linked_card_id);
    const rate = preferredRate?.rate ?? null;
    return {
      total: combineTotals(netWorthEntries(accounts, includeCredit), currency, rate),
      includedVisibleCount: visible.length,
      savingsTotal: combineTotals(typeEntries(accounts, ['savings']), currency, rate),
      checkingCashTotal: combineTotals(typeEntries(accounts, ['checking', 'cash']), currency, rate),
    };
  },
    [accounts, capitalAccounts, currency, preferredRate, includeCredit],
  );

  if (isLoadingAccs) {
    return (
      <div className="py-2.5 pb-5 lg:py-0 flex flex-col gap-4">
        <Skeleton variant="line" className="w-40" label={tr('loadingBalance')} />
        <Skeleton variant="tile" className="h-14" />
        <Skeleton variant="line" className="w-56" />
      </div>
    );
  }

  if (isAccsError) {
    return (
      <section
        aria-label={tr('balanceRegion')}
        className="py-2.5 pb-5 lg:py-0 flex flex-col gap-3"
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
  // First launch with dollars and no rate yet: a placeholder, not "Falta tasa" for a second.
  // How many characters the large line holds, so on desktop it can size itself to its column.
  const heroLength =
    total.kind === 'separate'
      ? formatMoney(total.totals[0]?.amount ?? 0, { currency: (total.totals[0]?.currency ?? currency) as CurrencyCode }).length
      : groupAmount(total).length;
  const waiting = waitingForRate(total.kind === 'separate', hasNumericRate, rateUnavailable);

  return (
    <section
      aria-label={tr('balanceRegion')}
      className="flex flex-col gap-3.5 lg:gap-6 py-2.5 pb-5 lg:py-0"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <span
            data-testid="home-total-label"
            data-mode={includeCredit ? 'net' : 'total'}
            className="small md:body text-ink-2"
          >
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

        {waiting ? (
          <div data-testid="home-total-skeleton" className="flex flex-col gap-2 mt-1">
            <Skeleton variant="tile" className="h-14 max-w-xs" label={tr('loadingBalance')} />
            <Skeleton variant="line" className="w-56" />
          </div>
        ) : (
        <div
          data-testid="home-total-figure"
          data-total-kind={total.kind}
          data-total={total.kind === 'separate' ? undefined : total.total}
          data-currency={total.kind === 'separate' ? undefined : total.currency}
          data-hero-fit
          style={{ '--hero-len': heroLength } as React.CSSProperties}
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
                  testId={i === 0 ? 'home-total-amount' : undefined}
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
                testId="home-total-amount"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="home-total-detail"
              data-kind={total.kind}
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
          </div>
        </div>
        )}
      </div>

      {/* Desktop only, inside the tinted block: what the total is made of. */}
      <dl className="hidden lg:flex flex-wrap gap-x-10 gap-y-3 border-t border-line-strong pt-4">
        <div data-testid="home-total-savings" className="flex flex-col gap-0.5">
          <dt className="label text-ink-2 whitespace-nowrap">{tr('savingsAccounts')}</dt>
          <dd className="title text-ink tabular-nums whitespace-nowrap">
            {waiting ? <Skeleton variant="line" className="h-6 w-32" /> : groupAmount(savingsTotal)}
          </dd>
        </div>
        <div data-testid="home-total-checking-cash" className="flex flex-col gap-0.5">
          <dt className="label text-ink-2 whitespace-nowrap">{tr('checkingCash')}</dt>
          <dd className="title text-ink tabular-nums whitespace-nowrap">
            {waiting ? <Skeleton variant="line" className="h-6 w-32" /> : groupAmount(checkingCashTotal)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
