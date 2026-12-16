'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { Button, ChangedValue, Skeleton, TOUCH_AREA, formatMoney, type CurrencyCode } from '@/components/atoms';
import { useCreditCardCycle } from '@/hooks/useMetrics';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import { rdDateOf } from '@/lib/rd-date';
import {
  daysBetween,
  dueStatus,
  dueTone,
  nextPaymentView,
  type DueTone,
  type NextPaymentSide,
} from '@/lib/card-payment';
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

const DUE_TONE_CLASSES: Record<DueTone, string> = {
  muted: 'text-ink-2',
  pending: 'text-pending',
  debit: 'text-debit',
};

// The link is small text; TOUCH_AREA gives it a 44 px target on touch screens.
const LINK_CLASSES = `${TOUCH_AREA} relative small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`;

/**
 * "Próximo pago" (Cuentas, component 1): how much to pay and by when leads the panel. Figures
 * from credit_card_cycle (Postgres). Nothing is invented: a minimum nobody recorded asks to be
 * noted, a paid one reads "Cubierto", a card without days asks for them, and a cutoff whose
 * balance is unknown (card added after it, doc 09 K1) says so instead of "Al día".
 */
export function NextPaymentBlock({ card, summary, secondaryCurrency }: NextPaymentBlockProps) {
  const openModal = useModalStore((s) => s.openModal);
  const { data: cycle, isLoading, isError, refetch } = useCreditCardCycle(card.id);
  const [sheet, setSheet] = useState<'pay' | 'statement' | null>(null);
  const t = useTranslations('accounts');
  const locale = useLocale() as Locale;

  const currencies = { primary: card.currency, secondary: secondaryCurrency };
  const heading = <h3 className="label text-ink-2">{t('next.title')}</h3>;

  if (isLoading) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2 pb-3.5" data-testid="next-payment-loading">
        <Skeleton variant="line" className="w-24" label={t('next.loading')} />
        <Skeleton variant="tile" className="h-8 w-56" />
        <Skeleton variant="line" className="w-40" />
        <Skeleton variant="tile" className="h-10 w-full" />
      </div>
    );
  }
  if (isError) {
    return (
      <section aria-label={t('next.title')} data-testid="next-payment" className="flex flex-col gap-1.5 pb-3.5">
        {heading}
        <div className="flex items-center justify-between gap-3">
          <span className="body text-ink">{t('next.loadError')}</span>
          <Button variant="ghost" size="sm" onClick={() => refetch()}>
            {t('next.retry')}
          </Button>
        </div>
      </section>
    );
  }

  const view = nextPaymentView(cycle ?? null, currencies);

  if (view.kind === 'setup' || !cycle) {
    return (
      <section aria-label={t('next.title')} data-testid="next-payment" className="flex flex-col gap-1.5 pb-3.5">
        {heading}
        <p className="title text-ink mt-1">{t('next.setupTitle')}</p>
        <p className="small text-ink-2">{t('next.setupBody')}</p>
        <Button
          variant="secondary"
          size="sm"
          className="mt-2 self-start"
          data-testid="next-payment-setup"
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
      data-testid="next-payment-record-statement"
      onClick={() => setSheet('statement')}
      className={cn(LINK_CLASSES, 'self-start')}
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
        // One layer: «Anotar» swaps «Pagar» for «Registrar corte», never a sheet over a sheet.
        onNoteStatement={() => setSheet('statement')}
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
    const today = rdDateOf(new Date().toISOString());
    return (
      <section aria-label={t('next.title')} data-testid="next-payment" className="flex flex-col gap-1.5 pb-3.5">
        {heading}
        <p className="title-l text-credit mt-1" data-testid="next-payment-settled">
          {t('next.upToDate')}
        </p>
        <p className="small text-ink-2">
          {t('next.nothingPending', { date: shortDate(view.lastCutoff, locale) })}
          {view.nextCutoff
            ? ` ${t('next.nextCutoff', {
                date: shortDate(view.nextCutoff, locale),
                days: Math.max(0, daysBetween(today, view.nextCutoff)),
              })}`
            : null}
        </p>
        {statementLink}
        {sheets}
      </section>
    );
  }

  const due = dueStatus(view.daysToDue);
  const tone = dueTone(view.daysToDue);
  const payButton = (
    <div className="flex items-center justify-between gap-3">
      {heading}
      <Button
        size="sm"
        variant={view.urgent ? 'strong' : 'secondary'}
        className="h-9 px-4"
        data-testid="next-payment-pay"
        onClick={() => setSheet('pay')}
      >
        {t('next.pay')}
      </Button>
    </div>
  );
  // A phrase, never "·" (owner, 2026-12-09): "Vence en 6 días, el 15 dic".
  const dueLine = (
    <p
      data-urgent={view.urgent ? '' : undefined}
      data-testid="next-payment-due"
      data-days={view.daysToDue}
      data-date={view.dueDate}
      className={cn('small flex items-center gap-1.5', DUE_TONE_CLASSES[tone])}
    >
      {t('next.dueWithDate', { due: t(`due.${due.key}`, { days: due.days }), date: shortDate(view.dueDate, locale) })}
    </p>
  );

  if (view.kind === 'unknown') {
    // Nothing of the cutoff is known: no figure at all, what is missing and how to bring it. The
    // minimums are asked for by «Anotar corte» too, so their row of «Anotar» would say it twice.
    return (
      <section aria-label={t('next.title')} data-testid="next-payment" className="flex flex-col gap-1.5 pb-3.5">
        {payButton}
        <div className="mt-1 flex flex-col gap-1" data-testid="next-payment-unknown">
          <p className="title text-ink">{t('next.unknownTitle', { date: shortDate(view.lastCutoff, locale) })}</p>
          <p className="small text-ink-2">{t('next.unknownBody')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              data-testid="next-payment-note-statement"
              onClick={() => setSheet('statement')}
              className={LINK_CLASSES}
            >
              {t('next.noteStatement')}
            </button>
            <Link
              href={`/accounts/import?accountId=${card.id}`}
              data-testid="next-payment-import-statement"
              className={LINK_CLASSES}
            >
              {t('next.importStatement')}
            </Link>
          </div>
        </div>
        {dueLine}
        {sheets}
      </section>
    );
  }

  const dual = view.sides.length > 1;
  const anyUnknown = view.sides.some((s) => s.pending === null);
  const showStatement = view.sides.some((s) => s.statement !== s.pending);
  // Dual cards put the currency in a column head, so the cells carry only the figure.
  const figure = (s: NextPaymentSide, value: number) => {
    const text = formatMoney(value, { currency: s.currency as CurrencyCode });
    return dual ? text.replace(`${s.currency} `, '') : text;
  };
  // Figures hug the right edge, in their own columns, so DOP and USD read side by side.
  const columns = dual ? 'grid-cols-[1fr_auto_auto]' : 'grid-cols-[1fr_auto]';

  return (
    <section aria-label={t('next.title')} data-testid="next-payment" className="flex flex-col gap-1.5 pb-3.5">
      {payButton}

      <div className="mt-1 flex flex-col gap-0.5">
        {view.sides.map((s) =>
          s.pending === null ? (
            <span
              key={s.side}
              data-pending={s.currency}
              data-unknown="true"
              data-testid={`next-payment-pending-${s.currency}`}
              className="flex items-baseline gap-3 small text-ink-2 py-1"
            >
              <span>{t('next.sideUnknown', { currency: s.currency })}</span>
              <button
                type="button"
                onClick={() => setSheet('statement')}
                aria-label={t('next.noteStatementIn', { currency: s.currency })}
                className={LINK_CLASSES}
              >
                {t('next.note')}
              </button>
            </span>
          ) : (
            <span
              key={s.side}
              data-pending={s.currency}
              data-testid={`next-payment-pending-${s.currency}`}
              className="money-card text-ink tabular-nums whitespace-nowrap"
            >
              <ChangedValue value={s.pending}>
                {formatMoney(s.pending, { currency: s.currency as CurrencyCode })}
              </ChangedValue>
            </span>
          ),
        )}
      </div>

      <div className="flex items-baseline justify-between gap-3">
        {dueLine}
        {/* The «Anotar» of the side without a cutoff already opens this sheet: no second link. */}
        {anyUnknown ? null : statementLink}
      </div>

      <div className={cn('mt-1 grid gap-x-6 gap-y-0.5 small tabular-nums', columns)}>
        {dual ? (
          <>
            <span />
            {view.sides.map((s) => (
              <span key={s.side} className="caption text-ink-2 text-right">
                {s.currency}
              </span>
            ))}
          </>
        ) : null}
        {showStatement ? (
          <>
            <span className="text-ink-2">{t('next.statement')}</span>
            {view.sides.map((s) => (
              <span key={s.side} className="text-right text-ink">
                {s.statement === null ? null : (
                  <ChangedValue value={s.statement}>{figure(s, s.statement)}</ChangedValue>
                )}
              </span>
            ))}
          </>
        ) : null}
        <span className="text-ink-2">{t('next.minimum')}</span>
        {view.sides.map((s) => (
          <span
            key={s.side}
            data-minimum={s.currency}
            data-testid={`next-payment-minimum-${s.currency}`}
            className="text-right text-ink"
          >
            {s.minimum.kind === 'note' ? (
              <button
                type="button"
                onClick={() => setSheet('statement')}
                aria-label={t('next.noteMinimumIn', { currency: s.currency })}
                className={LINK_CLASSES}
              >
                {t('next.note')}
              </button>
            ) : s.minimum.kind === 'covered' ? (
              <span className="text-credit">{t('next.covered')}</span>
            ) : (
              <ChangedValue value={s.minimum.amount}>{figure(s, s.minimum.amount)}</ChangedValue>
            )}
          </span>
        ))}
      </div>

      {sheets}
    </section>
  );
}
