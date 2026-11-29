'use client';

import { useMemo, useState } from 'react';
import { Button, Money, formatMoney, type CurrencyCode } from '@/components/atoms';
import { AmountInput, Field, SearchSelect, Segmented, TextInput } from '@/components/molecules';
import { Sheet } from '@/components/organisms';
import { useAccounts, useProfile, useSaveTransaction } from '@/hooks/useCatalogs';
import { useTransferTaxRate } from '@/hooks/useMetrics';
import { useYBankStore } from '@/store/useYBankStore';
import { toIsoDate } from '@/lib/spending';
import { sourceAmountForDestination } from '@/lib/transfer-amount';
import {
  DEFAULT_PAY_OPTION,
  defaultPaySide,
  payOptions,
  type CardCycleRow,
  type CardSide,
  type PayOption,
} from '@/lib/card-payment';
import type { CardSummaryRow } from '@/lib/credit-card';
import type { Account } from '@/types';

export interface CardPaymentSheetProps {
  open: boolean;
  onClose: () => void;
  card: Account;
  cycle: CardCycleRow;
  summary: CardSummaryRow | null;
  currencies: { primary: string; secondary: string | null };
}

type AmountChoice = PayOption | 'custom';

/**
 * "Pagar" (doc 09 P1–P6, T4b): one sheet instead of three buttons. It opens on "Al corte"
 * (what avoids interest) with the amount filled in; people see the amount before confirming.
 * The payment is a transfer saved by save_transaction(): the DB computes the DGII tax, and
 * for a different currency the server derives what leaves at the rate shown here.
 */
export function CardPaymentSheet(props: CardPaymentSheetProps) {
  // Remounted on every open so each payment starts from the defaults.
  if (!props.open) return null;
  return <CardPaymentSheetBody {...props} />;
}

function CardPaymentSheetBody({ onClose, card, cycle, summary, currencies }: CardPaymentSheetProps) {
  const { data: accounts = [] } = useAccounts();
  const { data: profile } = useProfile();
  const appRate = useYBankStore((s) => s.preferredRate?.rate ?? null);
  const save = useSaveTransaction();

  const hasSecondary = Boolean(cycle.secondary_id && currencies.secondary);
  const [side, setSide] = useState<CardSide>(() => defaultPaySide(cycle));
  const sideCurrency = (side === 'primary' ? currencies.primary : currencies.secondary) as CurrencyCode;
  const sideAccountId = side === 'primary' ? cycle.primary_id : (cycle.secondary_id as string);

  const options = payOptions(side, cycle, summary);
  const initialChoice = (opts: typeof options): AmountChoice =>
    opts.find((o) => o.option === DEFAULT_PAY_OPTION && o.amount !== null)?.option ??
    opts.find((o) => o.amount !== null)?.option ??
    'custom';
  const [choice, setChoice] = useState<AmountChoice>(() => initialChoice(options));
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

  const { data: taxRate, isSuccess: taxKnown } = useTransferTaxRate(source?.id ?? null, sideAccountId);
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
    const nextChoice = initialChoice(nextOptions);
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

  const chooseOption = (next: AmountChoice) => {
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
        note: `Pago tarjeta ${card.name}`,
      });
      onClose();
    } catch (e) {
      // The sheet stays open with what was typed.
      setError(e instanceof Error ? e.message : 'No se pudo registrar el pago.');
    }
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title="Pagar tarjeta"
      description={card.name}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancelar
          </Button>
          <Button onClick={pay} disabled={!canPay} loading={save.isPending}>
            {amount !== null ? `Pagar ${formatMoney(amount, { currency: sideCurrency })}` : 'Pagar'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {hasSecondary ? (
          <Segmented<CardSide>
            aria-label="Saldo que pagas"
            fullWidth
            value={side}
            onChange={changeSide}
            options={[
              { value: 'primary', label: `Saldo en ${currencies.primary}` },
              { value: 'secondary', label: `Saldo en ${currencies.secondary}` },
            ]}
          />
        ) : null}

        <div className="flex flex-col gap-3">
          <Segmented<AmountChoice>
            aria-label="Cuánto pagas"
            fullWidth
            size="sm"
            value={choice}
            onChange={chooseOption}
            options={options.map((o) => ({ value: o.option, label: o.label, disabled: o.amount === null }))}
          />
          <AmountInput
            id="pay-amount"
            aria-label="Monto a pagar"
            variant="hero"
            currency={sideCurrency}
            value={amountText}
            onChange={(next) => {
              setAmountText(next);
              const match = options.find((o) => o.amount !== null && o.amount === Number(next));
              setChoice(match ? match.option : 'custom');
            }}
          />
        </div>

        <Field label="Desde" htmlFor="pay-source" required>
          <SearchSelect
            id="pay-source"
            options={sources.map((a) => ({
              id: a.id,
              label: a.name,
              subLabel: `${a.currency} · ${a.institution?.name || 'Efectivo'}`,
            }))}
            value={sourceId}
            onChange={setSourceId}
            placeholder="Elige la cuenta"
            emptyText="No tienes cuentas para pagar"
          />
        </Field>

        {crossCurrency && source ? (
          <Field
            label="Tasa (DOP por USD)"
            htmlFor="pay-rate"
            hint="La del comprobante del banco, si la tienes."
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
            <span>
              Sale ≈{' '}
              <Money value={leaves} currency={source.currency as CurrencyCode} size="small" className="text-ink font-semibold" />{' '}
              de {source.name}
            </span>
          ) : null}
          {taxKnown ? (
            taxRate ? (
              <span>Más la comisión DGII ({(taxRate * 100).toFixed(2)} %)</span>
            ) : (
              <span>Sin comisión DGII</span>
            )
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
