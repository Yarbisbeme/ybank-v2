'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, formatMoney, toast, type CurrencyCode } from '@/components/atoms';
import { AmountInput, Field, Segmented } from '@/components/molecules';
import { Sheet, SheetPresence, useSheetLinger } from '@/components/organisms';
import { recordCardStatement } from '@/lib/actions/cards';
import { metricsKeys } from '@/lib/metrics-keys';
import { sideStatementUnknown, type CardCycleRow, type CardSide } from '@/lib/card-payment';

export interface CardStatementSheetProps {
  open: boolean;
  onClose: () => void;
  cardName: string;
  cycle: CardCycleRow;
  currencies: { primary: string; secondary: string | null };
}

const dateLabel = (iso: string, locale: Locale) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d));
};

/**
 * "Registrar corte" (doc 09 §4.2): the statement balance and the minimum payment, which only the
 * bank knows. A dual card shows one currency at a time (owner, 2026-12-09) and saves the four
 * values. What is left empty keeps its value. When the cutoff is unknown (doc 09 K1) the balance
 * is what is missing, so it leads and says so; there is no computed figure to offer.
 */
export function CardStatementSheet(props: CardStatementSheetProps) {
  // Remounted on every open so it starts from the card's values; kept while it sinks away.
  const { present, session } = useSheetLinger(props.open);
  if (!present) return null;
  return (
    <SheetPresence open={props.open}>
      <CardStatementSheetBody key={session} {...props} />
    </SheetPresence>
  );
}

function CardStatementSheetBody({ onClose, cardName, cycle, currencies }: CardStatementSheetProps) {
  const queryClient = useQueryClient();
  const t = useTranslations('statement');
  const locale = useLocale();
  const hasSecondary = Boolean(cycle.secondary_id && currencies.secondary);
  const initial = (value: number | null) => (value !== null && value !== undefined ? String(value) : '');

  const [minPrimary, setMinPrimary] = useState(() => initial(cycle.minimum_payment_primary));
  const [minSecondary, setMinSecondary] = useState(() => initial(cycle.minimum_payment_secondary));
  const unknown = { primary: sideStatementUnknown(cycle, 'primary'), secondary: sideStatementUnknown(cycle, 'secondary') };
  // A balance already taken from the bank is shown to correct; a computed one is only a hint.
  // With an unknown cutoff, a side that has a balance can only have it from the bank.
  const fromBank = (side: CardSide) =>
    cycle.statement_source === 'bank' || (cycle.statement_source === 'unknown' && !unknown[side]);
  const [stPrimary, setStPrimary] = useState(() => (fromBank('primary') ? initial(cycle.statement_balance_primary) : ''));
  const [stSecondary, setStSecondary] = useState(() =>
    fromBank('secondary') ? initial(cycle.statement_balance_secondary) : '',
  );
  // Opens on the currency whose cutoff is missing, pesos first.
  const [side, setSide] = useState<CardSide>(() => (!unknown.primary && hasSecondary && unknown.secondary ? 'secondary' : 'primary'));
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async () => {
      const figure = (text: string) => (text.trim() === '' ? undefined : Number(text));
      const res = await recordCardStatement({
        cardId: cycle.primary_id,
        minimumPrimary: figure(minPrimary),
        minimumSecondary: hasSecondary ? figure(minSecondary) : undefined,
        statementPrimary: figure(stPrimary),
        statementSecondary: hasSecondary ? figure(stSecondary) : undefined,
      });
      if (!res.success) throw new Error(res.error);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
      toast.success(t('saved'));
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : t('error')),
  });

  const primary = currencies.primary as CurrencyCode;
  const secondary = (currencies.secondary ?? 'USD') as CurrencyCode;
  // No balance at the cutoff means nothing was computed: never "calculado: DOP 0.00" (even when
  // the side is paid off and so not "unknown" for the block, #278).
  const balanceHint = (s: CardSide, value: number | null, currency: CurrencyCode) =>
    unknown[s] || value === null || value === undefined
      ? t('unknownHint')
      : fromBank(s)
        ? undefined
        : t('computedHint', { amount: formatMoney(Number(value), { currency }) });

  // One currency's two fields: the balance first, then the minimum.
  const fields = (s: CardSide) => {
    const primarySide = s === 'primary';
    const currency = primarySide ? primary : secondary;
    const suffix = primarySide ? 'primary' : 'secondary';
    return (
      <>
        <Field
          label={hasSecondary ? t('balance') : t('balanceIn', { currency })}
          htmlFor={`st-balance-${suffix}`}
          hint={balanceHint(s, primarySide ? cycle.statement_balance_primary : cycle.statement_balance_secondary, currency)}
        >
          <AmountInput
            id={`st-balance-${suffix}`}
            currency={currency}
            value={primarySide ? stPrimary : stSecondary}
            onChange={primarySide ? setStPrimary : setStSecondary}
          />
        </Field>
        <Field label={hasSecondary ? t('minimum') : t('minimumIn', { currency })} htmlFor={`st-min-${suffix}`}>
          <AmountInput
            id={`st-min-${suffix}`}
            currency={currency}
            value={primarySide ? minPrimary : minSecondary}
            onChange={primarySide ? setMinPrimary : setMinSecondary}
          />
        </Field>
      </>
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('title')}
      description={t('subtitle', { name: cardName, date: cycle.last_cutoff ? dateLabel(cycle.last_cutoff, locale) : '' })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="small text-ink-2">{t('intro')}</p>

        {hasSecondary ? (
          <Segmented<CardSide>
            aria-label={t('currency')}
            data-testid="statement-currency"
            fullWidth
            value={side}
            onChange={setSide}
            options={[
              { value: 'primary', label: t('currencyIn', { currency: primary }) },
              { value: 'secondary', label: t('currencyIn', { currency: secondary }) },
            ]}
          />
        ) : null}

        {fields(hasSecondary ? side : 'primary')}

        {error ? (
          <p role="alert" className="small text-debit">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
