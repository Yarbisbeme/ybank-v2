'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Skeleton, formatMoney, type CurrencyCode } from '@/components/atoms';
import { AmountInput, Field, SearchSelect, Segmented, TextInput } from '@/components/molecules';
import { Sheet, SheetPresence, useSheetLinger } from '@/components/organisms';
import { useAccounts, useProfile, useSaveTransaction } from '@/hooks/useCatalogs';
import { useTransferTaxRate } from '@/hooks/useMetrics';
import { useYBankStore } from '@/store/useYBankStore';
import { toIsoDate } from '@/lib/spending';
import { sourceAmountForDestination } from '@/lib/transfer-amount';
import {
  defaultPaySide,
  initialPayChoice,
  payChoiceForAmount,
  payOptions,
  type CardCycleRow,
  type CardSide,
  type PayChoice,
} from '@/lib/card-payment';
import { PayOptions } from './PayOptions';
import type { CardSummaryRow } from '@/lib/credit-card';
import type { Account } from '@/types';

export interface CardPaymentSheetProps {
  open: boolean;
  onClose: () => void;
  card: Account;
  cycle: CardCycleRow;
  summary: CardSummaryRow | null;
  currencies: { primary: string; secondary: string | null };
  /** «Anotar» when the cutoff is unknown: the caller swaps this sheet for «Registrar corte». */
  onNoteStatement?: () => void;
}

/**
 * "Pagar" (doc 09 P1–P6, T4b): one sheet instead of three buttons. It opens on "Al corte"
 * (what avoids interest) with the amount filled in; people see the amount before confirming.
 * With the cutoff unknown nothing is chosen and the amount is empty (owner, 2026-12-09).
 * The payment is a transfer saved by save_transaction(): the DB computes the DGII tax, and
 * for a different currency the server derives what leaves at the rate shown here.
 */
export function CardPaymentSheet(props: CardPaymentSheetProps) {
  // Remounted on every open so each payment starts from the defaults; kept while it sinks away.
  const { present, session } = useSheetLinger(props.open);
  if (!present) return null;
  return (
    <SheetPresence open={props.open}>
      <CardPaymentSheetBody key={session} {...props} />
    </SheetPresence>
  );
}

function CardPaymentSheetBody({ onClose, card, cycle, summary, currencies, onNoteStatement }: CardPaymentSheetProps) {
  const { data: accounts = [] } = useAccounts();
  const { data: profile } = useProfile();
  const appRate = useYBankStore((s) => s.preferredRate?.rate ?? null);
  const save = useSaveTransaction();
  const t = useTranslations('pay');

  const hasSecondary = Boolean(cycle.secondary_id && currencies.secondary);
  const [side, setSide] = useState<CardSide>(() => defaultPaySide(cycle));
  const sideCurrency = (side === 'primary' ? currencies.primary : currencies.secondary) as CurrencyCode;
  const sideAccountId = side === 'primary' ? cycle.primary_id : (cycle.secondary_id as string);

  const options = payOptions(side, cycle, summary);
  const [choice, setChoice] = useState<PayChoice>(() => initialPayChoice(options));
  const [amountText, setAmountText] = useState(() => {
    const preset = options.find((o) => o.option === choice)?.amount;
    return preset ? String(preset) : '';
  });

  // Sources: own accounts that are not credit cards, same currency first (no conversion),
  // the main account before the rest.
  const sources = useMemo(() => {
    const own = accounts.filter((a) => a.is_active && a.type !== 'credit_card');
    const rank = (a: Account) =>
      (a.currency === sideCurrency ? 0 : 2) + (a.id === profile?.primary_account_id ? 0 : 1);
    return [...own].sort((a, b) => rank(a) - rank(b));
  }, [accounts, sideCurrency, profile?.primary_account_id]);
  const [sourceId, setSourceId] = useState<string>(() => sources[0]?.id ?? '');
  const source = sources.find((a) => a.id === sourceId) ?? null;

  const crossCurrency = Boolean(source && source.currency !== sideCurrency);
  const [rateText, setRateText] = useState(() => (appRate ? String(appRate) : ''));
  const rate = Number(rateText) > 0 ? Number(rateText) : null;

  const { data: taxRate, isSuccess: taxKnown, isPending: taxPending } = useTransferTaxRate(source?.id ?? null, sideAccountId);
  // The rule on its way keeps its line, so the buttons below do not jump when it arrives.
  const taxLoading = Boolean(source) && taxPending;
  const [error, setError] = useState<string | null>(null);

  const amount = Number(amountText) > 0 ? Number(amountText) : null;
  const leaves =
    amount !== null && source && (!crossCurrency || rate !== null)
      ? sourceAmountForDestination(amount, rate ?? 1, source.currency, sideCurrency)
      : null;
  const canPay = amount !== null && source !== null && (!crossCurrency || rate !== null) && !save.isPending;

  const changeSide = (next: CardSide) => {
    setSide(next);
    const nextOptions = payOptions(next, cycle, summary);
    const nextChoice = initialPayChoice(nextOptions);
    setChoice(nextChoice);
    const preset = nextOptions.find((o) => o.option === nextChoice)?.amount;
    setAmountText(preset ? String(preset) : '');
    // Keep the source only if it still avoids a conversion; else pick the best one again.
    const nextCurrency = next === 'primary' ? currencies.primary : currencies.secondary;
    const sameCurrency = accounts.find(
      (a) => a.is_active && a.type !== 'credit_card' && a.currency === nextCurrency,
    );
    if (source?.currency !== nextCurrency && sameCurrency) setSourceId(sameCurrency.id);
  };

  const chooseOption = (next: PayChoice) => {
    setChoice(next);
    const preset = options.find((o) => o.option === next)?.amount;
    if (preset) setAmountText(String(preset));
  };

  const pay = async () => {
    if (!canPay || !source || amount === null) return;
    setError(null);
    try {
      await save.mutateAsync({
        type: 'transfer',
        accountId: source.id,
        destinationAccountId: sideAccountId,
        destinationAmount: amount,
        // Optimistic row only: the server derives what leaves from destinationAmount.
        amount: leaves ?? amount,
        ...(crossCurrency && rate ? { exchangeRate: rate } : {}),
        date: toIsoDate(new Date()),
        note: t('note', { name: card.name }),
      });
      onClose();
    } catch (e) {
      // The sheet stays open with what was typed.
      setError(e instanceof Error ? e.message : t('error'));
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('title')}
      description={card.name}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('cancel')}
          </Button>
          <Button onClick={pay} disabled={!canPay} loading={save.isPending}>
            {amount !== null ? t('payAmount', { amount: formatMoney(amount, { currency: sideCurrency }) }) : t('pay')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {hasSecondary ? (
          <Segmented<CardSide>
            aria-label={t('side')}
            fullWidth
            value={side}
            onChange={changeSide}
            options={[
              { value: 'primary', label: t('sideIn', { currency: currencies.primary }) },
              { value: 'secondary', label: t('sideIn', { currency: currencies.secondary ?? '' }) },
            ]}
          />
        ) : null}

        <div className="flex flex-col gap-3">
          <PayOptions options={options} value={choice} onChange={chooseOption} onNoteStatement={onNoteStatement} />
          <AmountInput
            id="pay-amount"
            aria-label={t('amount')}
            variant="hero"
            currency={sideCurrency}
            value={amountText}
            onChange={(next) => {
              setAmountText(next);
              setChoice(payChoiceForAmount(options, next));
            }}
          />
        </div>

        <Field label={t('from')} htmlFor="pay-source" required>
          <SearchSelect
            id="pay-source"
            options={sources.map((a) => ({
              id: a.id,
              label: a.name,
              subLabel: `${a.currency} · ${a.institution?.name || t('cash')}`,
            }))}
            value={sourceId}
            onChange={setSourceId}
            placeholder={t('chooseAccount')}
            emptyText={t('noAccounts')}
          />
        </Field>

        {crossCurrency && source ? (
          <Field
            label={t('rate')}
            htmlFor="pay-rate"
            hint={t('rateHint')}
            required
          >
            <TextInput
              id="pay-rate"
              inputMode="decimal"
              value={rateText}
              invalid={rate === null}
              onChange={(e) => setRateText(e.target.value.replace(/[^\d.]/g, ''))}
            />
          </Field>
        ) : null}

        <div className="flex flex-col gap-1 small text-ink-2" aria-live="polite">
          {crossCurrency && leaves !== null && source ? (
            <span data-testid="transfer-leaves">{t.rich('leaves', { amount: formatMoney(leaves, { currency: source.currency as CurrencyCode }), account: source.name, strong: (chunks) => <strong className="text-ink font-semibold tabular-nums">{chunks}</strong> })}</span>
          ) : null}
          {taxKnown ? (
            <span data-testid="transfer-tax" data-rate={taxRate ? (taxRate * 100).toFixed(2) : '0'}>
              {taxRate ? t('taxRate', { rate: (taxRate * 100).toFixed(2) }) : t('noTax')}
            </span>
          ) : taxLoading ? (
            <span className="flex h-[18px] items-center" data-testid="transfer-tax-loading">
              <Skeleton variant="line" className="h-3 w-52" />
            </span>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="small text-debit">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
