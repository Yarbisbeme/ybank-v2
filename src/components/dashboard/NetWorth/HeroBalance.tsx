'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Account } from '@/types';
import { useAccounts } from '@/hooks/useCatalogs';
import { useDashboardSpending } from '@/hooks/useMetrics';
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
  Money,
  Skeleton,
  YMark,
  formatMoney,
  type CurrencyCode,
} from '@/components/atoms';
import { Segmented } from '@/components/molecules';

const CURRENCY_OPTIONS: { value: 'DOP' | 'USD'; label: string }[] = [
  { value: 'DOP', label: 'DOP' },
  { value: 'USD', label: 'USD' },
];

const DEBT_OPTIONS: { value: 'without' | 'with'; label: string }[] = [
  { value: 'without', label: 'Sin deudas' },
  { value: 'with', label: 'Con deudas' },
];

/** Protagonist balance panel matching YBank 2.0 desktop-home without truncation. */
export default function HeroBalance() {
  const { preferredRate, isCalculatingRate, updateRateContext } = useYBankStore();
  // Same preference as Ajustes → Moneda, saved in the profile.
  const { currency, setCurrency } = useCurrencyPreference();
  const [includeCredit, setIncludeCredit] = useState(false);

  const { data: accounts = [], isLoading: isLoadingAccs } = useAccounts();
  // Complete figures from Postgres (the table only holds one page of movements).
  const { data: spendingRows = [], isLoading: isLoadingTx, window: spendWindow } = useDashboardSpending();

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
      savingsCount,
      liquidCount,
      includedVisibleCount,
      excludedVisibleCount,
    } = useMemo(
      () => ({
        total: combineTotals(netWorthEntries(accounts, includeCredit), currency, preferredRate?.rate ?? null),
        savingsCount: capitalAccounts.filter((a: Account) => a.type === 'savings').length,
        liquidCount: capitalAccounts.filter((a: Account) => a.type === 'checking' || a.type === 'cash').length,
        includedVisibleCount: capitalAccounts.filter((a: Account) => !a.linked_card_id).length,
        excludedVisibleCount: excludedAccounts.filter((a: Account) => !a.linked_card_id).length,
      }),
      [accounts, capitalAccounts, excludedAccounts, currency, preferredRate, includeCredit],
    );

  const { monthExpenses, savingsDeltaPct, spendLeftOut } = useMemo(() => {
    const totals = monthSpendTotals(spendingRows, spendWindow, {
      currency,
      rate: preferredRate?.rate ?? null,
    });
    return {
      monthExpenses: totals.current,
      savingsDeltaPct: totals.savingsDeltaPct,
      spendLeftOut: totals.excluded,
    };
  }, [spendingRows, spendWindow, currency, preferredRate]);

  if (isLoadingAccs || isLoadingTx) {
    return (
      <div className="py-1 md:rounded-panel md:border md:border-line md:bg-surface md:p-6 flex flex-col gap-4 h-full">
        <Skeleton variant="line" className="w-40" label="Cargando balance" />
        <Skeleton variant="tile" className="h-14" />
        <Skeleton variant="line" className="w-56" />
      </div>
    );
  }

  return (
    <section
      aria-label="Balance general"
      className="h-full flex flex-col justify-between gap-2 md:gap-5 py-1 md:rounded-panel md:border md:border-line md:bg-surface md:p-6"
    >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="small md:body text-ink-2">
                {includeCredit ? 'Balance neto' : 'Tienes en total'}
              </span>
              {isCalculatingRate ? (
                <YMark size={14} animation="loop" tone="action" />
              ) : null}
            </div>

        <div className="flex flex-wrap items-center gap-2">
                <Segmented<'without' | 'with'>
                  aria-label="Incluir deudas"
                  size="sm"
                  options={DEBT_OPTIONS}
                  value={includeCredit ? 'with' : 'without'}
                  onChange={(val) => setIncludeCredit(val === 'with')}
                />

                <div className="hidden md:block">
                  <Segmented<'DOP' | 'USD'>
                    aria-label="Moneda de visualización"
                    size="sm"
                    options={CURRENCY_OPTIONS}
                    value={currency}
                    onChange={setCurrency}
                  />
                </div>
              </div>
            </div>

                <div
                  data-total-kind={total.kind}
                  className="flex flex-col md:flex-row md:flex-wrap md:items-baseline gap-x-4 gap-y-1"
                >
                  {total.kind === 'separate' ? (
                    // No rate: each currency apart, never added 1:1.
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      {total.totals.map((t, i) => (
                        <Money
                          key={t.currency}
                          value={t.amount}
                          currency={t.currency as CurrencyCode}
                          size={i === 0 ? 'hero' : 'l'}
                          tone={t.amount < 0 ? 'debit' : 'default'}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="flex items-baseline gap-2">
                      {total.kind === 'combined' ? (
                        <span aria-label="aproximado" className="money-l text-ink-2">≈</span>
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
                    <span className="small md:body text-ink-2 tabular-nums">
                      {total.kind === 'combined'
                        ? `Incluye ${total.included.map((o) => formatMoney(o.amount, { currency: o.currency as CurrencyCode })).join(' y ')} con la tasa del día`
                        : total.kind === 'separate'
                          ? 'Sin tasa del día para combinar monedas'
                          : `${includedVisibleCount} ${includedVisibleCount === 1 ? 'cuenta' : 'cuentas'}`}
                    </span>
                    {excludedVisibleCount > 0 ? (
                      <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2 tabular-nums">
                        {excludedVisibleCount === 1
                          ? '1 cuenta fuera del capital'
                          : `${excludedVisibleCount} cuentas fuera del capital`}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="hidden md:flex flex-wrap items-center gap-x-10 gap-y-3 border-t border-line pt-4">
                  <div className="flex flex-col gap-0.5">
                    <span className="label text-ink-2">Cuentas de ahorro</span>
                    <span className="title text-ink tabular-nums">{savingsCount}</span>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <span className="label text-ink-2">Corriente y efectivo</span>
                    <span className="title text-ink tabular-nums">{liquidCount}</span>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <span className="label text-ink-2">Este mes</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="title text-ink tabular-nums">
                        {monthExpenses > 0
                          ? formatMoney(-monthExpenses, { currency })
                          : formatMoney(0, { currency })}
                      </span>
                      {savingsDeltaPct !== null && savingsDeltaPct > 0 ? (
                        <AchievementBadge label={`−${savingsDeltaPct}% vs mes ant.`} />
                      ) : null}
                    </div>
                    {spendLeftOut.length > 0 ? (
                      <span className="nav text-ink-2">Sin gastos en {spendLeftOut.join(' y ')} (sin tasa)</span>
                    ) : null}
                  </div>
                </div>
              </section>
            );
}
