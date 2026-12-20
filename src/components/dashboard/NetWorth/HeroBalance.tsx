'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Account } from '@/types';
import { useAccounts } from '@/hooks/useCatalogs';
import {
  combineTotals,
  debtPart,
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
import { cn } from '@/lib/utils';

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

/** The ring's share and the amount for the line under the total, formatted in its currency. */
function debtShare(assets: CombinedTotal, net: CombinedTotal, hasCards: boolean) {
  const { share, owed, currency } = debtPart(assets, net);
  const amount = owed > 0 && currency ? formatMoney(owed, { currency: currency as CurrencyCode }) : null;
  return { hasCards, share, amount };
}

const RING_R = 15;
const RING_C = 2 * Math.PI * RING_R;

/**
 * The switch between what you have and what is left after debts (owner 2026-12-20): a ring by
 * the total, white for what you have and debit-coloured for the share you owe. Pressed, the
 * debt's arc lets go and the total becomes what is left. It replaces the «Sin deudas / Con
 * deudas» control, so Inicio has one figure and no extra bar.
 */
function DebtRing({
  share,
  pressed,
  label,
  onToggle,
}: {
  share: number;
  pressed: boolean;
  label: string;
  onToggle: () => void;
}) {
  const debt = RING_C * share;
  const arcMotion =
    'transition-[stroke-dasharray,stroke-dashoffset,opacity] duration-250 ease-standard motion-reduce:transition-none';
  return (
    <button
      type="button"
      data-testid="home-debt-ring"
      data-share={share.toFixed(3)}
      aria-pressed={pressed}
      aria-label={label}
      onClick={onToggle}
      className="relative shrink-0 inline-flex h-11 w-11 items-center justify-center rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      <svg viewBox="0 0 40 40" className="h-10 w-10 -rotate-90" aria-hidden="true">
        {/* What is left (or everything you have): starts where the debt ends. */}
        <circle
          cx="20"
          cy="20"
          r={RING_R}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          className={cn('text-ink', arcMotion)}
          strokeDasharray={pressed ? `${RING_C - debt} ${RING_C}` : `${RING_C} ${RING_C}`}
          strokeDashoffset={pressed ? -debt : 0}
        />
        {/* What you owe: solid while counted, a dotted outline once subtracted. */}
        <circle
          cx="20"
          cy="20"
          r={RING_R}
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          className={cn('text-debit', arcMotion)}
          strokeDasharray={`${debt} ${RING_C}`}
          opacity={pressed || debt === 0 ? 0 : 1}
        />
        {pressed && debt > 0 ? (
          <circle
            cx="20"
            cy="20"
            r={RING_R}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2 3"
            className="text-debit opacity-80"
          />
        ) : null}
      </svg>
    </button>
  );
}

/** Protagonist balance panel: only what you have (the month's spending lives in "En qué se fue"). */
export default function HeroBalance() {
  const { preferredRate, rateUnavailable, updateRateContext } = useYBankStore();
  // Currency is configured in Ajustes -> Moneda and shared across Inicio.
  const { currency } = useCurrencyPreference();
  const [includeCredit, setIncludeCredit] = useState(false);
  const tr = useTranslations('home');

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
  const { total, debts, includedVisibleCount, savingsTotal, checkingCashTotal } = useMemo(() => {
    const visible = capitalAccounts.filter((a: Account) => !a.linked_card_id);
    const rate = preferredRate?.rate ?? null;
    const assets = combineTotals(netWorthEntries(accounts, false), currency, rate);
    const net = combineTotals(netWorthEntries(accounts, true), currency, rate);
    return {
      total: includeCredit ? net : assets,
      debts: debtShare(
        assets,
        net,
        accounts.some((a: Account) => a.type === 'credit_card' && a.is_active),
      ),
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
        <span className="small md:body text-ink-2">
          {includeCredit ? tr('net') : tr('total')}
        </span>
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
        <span
          data-testid="home-total-label"
          data-mode={includeCredit ? 'net' : 'total'}
          className="small md:body text-ink-2"
        >
          {includeCredit ? tr('net') : tr('total')}
        </span>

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
          className="flex flex-col gap-1 mt-1"
        >
          <div className="flex items-center justify-between gap-3">
          {/* Only the figure sizes itself to the column (desktop), so the ring never pushes it. */}
          <div data-hero-fit style={{ '--hero-len': heroLength } as React.CSSProperties} className="min-w-0 flex-1">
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
            <Money
              value={total.total}
              currency={total.currency as CurrencyCode}
              size="hero"
              tone={total.total < 0 ? 'debit' : 'default'}
              testId="home-total-amount"
            />
          )}
          </div>
          {debts.hasCards ? (
            <DebtRing
              share={debts.share}
              pressed={includeCredit}
              label={tr('subtractDebts')}
              onToggle={() => setIncludeCredit((on) => !on)}
            />
          ) : null}
          </div>

          <div className="flex flex-col gap-0.5">
            <span
              data-testid="home-total-detail"
              data-kind={total.kind}
              className={
                total.kind === 'separate'
                  ? 'small md:body text-pending font-medium tabular-nums'
                  : 'small md:body text-ink-2 tabular-nums'
              }
            >
              {/* «≈» lives here, small, not in front of the figure (owner 2026-12-20). */}
              {total.kind === 'combined' ? (
                <span aria-label={tr('approximate')}>≈ </span>
              ) : null}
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
            {/* What you owe shows only once the ring subtracts it: Inicio opens calm. */}
            {includeCredit && debts.amount ? (
              <span data-testid="home-debts-subtracted" className="small font-semibold text-debit tabular-nums">
                {tr('debtsSubtracted', { amount: debts.amount })}
              </span>
            ) : null}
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
