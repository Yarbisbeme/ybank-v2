'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { Button, ChangedValue, Skeleton, formatMoney, type CurrencyCode } from '@/components/atoms';
import { useCreditCardCycle } from '@/hooks/useMetrics';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import { dueStatus, nextPaymentView, type NextPaymentSide } from '@/lib/card-payment';
import type { CardSummaryRow } from '@/lib/credit-card';
import type { Account } from '@/types';
import { CardPaymentSheet } from './CardPaymentSheet';
import { CardStatementSheet } from './CardStatementSheet';

export interface NextPaymentBlockProps {
  card: Account;
  summary: CardSummaryRow | null;
  /** Currency of the dollar side of a dual card, or null. */
  secondaryCurrency: string | null;
}

const shortDate = (iso: string, locale: Locale) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'short' })
    .format(new Date(y, m - 1, d))
    .replace('.', '');
};

/**
 * "Próximo pago" (doc 09 §5, T4b): when the payment is due and how much is left of the
 * statement, per currency, with one "Pagar" that opens the sheet. Figures from
 * credit_card_cycle (Postgres). Nothing is invented: a minimum nobody recorded asks to be noted.
 */
export function NextPaymentBlock({ card, summary, secondaryCurrency }: NextPaymentBlockProps) {
  const openModal = useModalStore((s) => s.openModal);
  const { data: cycle, isLoading, isError, refetch } = useCreditCardCycle(card.id);
  const [sheet, setSheet] = useState<'pay' | 'statement' | null>(null);
  const t = useTranslations('accounts');
  const locale = useLocale();

  const currencies = { primary: card.currency, secondary: secondaryCurrency };

  if (isLoading) {
    return <Skeleton variant="tile" className="h-20 w-full" label={t('next.loading')} />;
  }
  if (isError) {
    return (
      <div className="flex items-center justify-between gap-3 py-1">
        <span className="small text-ink-2">{t('next.loadError')}</span>
        <Button variant="ghost" size="sm" onClick={() => refetch()}>
          {t('next.retry')}
        </Button>
      </div>
    );
  }

  const view = nextPaymentView(cycle ?? null, currencies);

  if (view.kind === 'setup' || !cycle) {
    return (
      <section aria-label={t('next.title')} className="flex items-center justify-between gap-3 py-1">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h3 className="label text-ink-2">{t('next.title')}</h3>
          <p className="body text-ink">{t('next.setupTitle')}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => openModal('account', { accountId: card.id })}
        >
          {t('next.setup')}
        </Button>
      </section>
    );
  }

  const statementLink = (
    <button
      type="button"
      onClick={() => setSheet('statement')}
      className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer self-start rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      {t('next.recordStatement')}
    </button>
  );

  const sheets = (
    <>
      <CardPaymentSheet
        open={sheet === 'pay'}
        onClose={() => setSheet(null)}
        card={card}
        cycle={cycle}
        summary={summary}
        currencies={currencies}
      />
      <CardStatementSheet
        open={sheet === 'statement'}
        onClose={() => setSheet(null)}
        cardName={card.name}
        cycle={cycle}
        currencies={currencies}
      />
    </>
  );

  if (view.kind === 'settled') {
    return (
      <section aria-label={t('next.title')} className="flex flex-col gap-1.5 py-1">
        <h3 className="label text-ink-2">{t('next.title')}</h3>
        <p className="title-s text-credit">{t('next.upToDate')}</p>
        <p className="small text-ink-2">
          {t('next.nothingPending', { date: cycle.last_cutoff ? shortDate(cycle.last_cutoff, locale) : '' })}
        </p>
        {statementLink}
        {sheets}
      </section>
    );
  }

  const twoColumns = view.sides.length > 1;
  const due = dueStatus(view.daysToDue);
  const dueText = t(`due.${due.key}`, { days: due.days });
  const showStatement = view.sides.some((s) => s.statement !== s.pending);
  const cell = (s: NextPaymentSide, value: number) => (
    <ChangedValue value={value}>
      {formatMoney(value, { currency: s.currency as CurrencyCode })}
    </ChangedValue>
  );

  return (
    <section aria-label={t('next.title')} className="flex flex-col gap-3 py-1">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h3 className="label text-ink-2">{t('next.title')}</h3>
          <p
            data-urgent={view.urgent ? '' : undefined}
            className={cn('title-s', view.urgent ? 'text-pending' : 'text-ink')}
          >
            {dueText} · {shortDate(view.dueDate, locale)}
          </p>
        </div>
        <Button size="sm" onClick={() => setSheet('pay')}>
          {t('next.pay')}
        </Button>
      </div>

      <table className="w-full small tabular-nums">
        <thead className={twoColumns ? undefined : 'sr-only'}>
          <tr>
            <th scope="col" className="sr-only">{t('next.concept')}</th>
            {view.sides.map((s) => (
              <th key={s.side} scope="col" className="nav font-normal text-ink-2 text-right pb-1">
                {s.currency}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className="text-left font-normal text-ink-2 py-0.5">{t('next.pending')}</th>
            {view.sides.map((s) => (
              <td key={s.side} data-pending={s.currency} className="text-right font-semibold text-ink py-0.5 pl-4">
                {cell(s, s.pending)}
              </td>
            ))}
          </tr>
          {showStatement ? (
            <tr>
              <th scope="row" className="text-left font-normal text-ink-2 py-0.5">{t('next.statement')}</th>
              {view.sides.map((s) => (
                <td key={s.side} className="text-right text-ink-2 py-0.5 pl-4">
                  {cell(s, s.statement)}
                </td>
              ))}
            </tr>
          ) : null}
          <tr>
            <th scope="row" className="text-left font-normal text-ink-2 py-0.5">{t('next.minimum')}</th>
            {view.sides.map((s) => (
              <td key={s.side} data-minimum={s.currency} className="text-right text-ink py-0.5 pl-4">
                {s.minimumPending === null ? (
                  <button
                    type="button"
                    onClick={() => setSheet('statement')}
                    aria-label={t('next.noteMinimumIn', { currency: s.currency })}
                    className="text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                  >
                    {t('next.note')}
                  </button>
                ) : (
                  cell(s, s.minimumPending)
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>

      {view.sides.some((s) => s.minimumPending !== null) ? statementLink : null}
      {sheets}
    </section>
  );
}
