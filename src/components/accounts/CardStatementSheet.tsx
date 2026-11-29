'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, formatMoney, toast, type CurrencyCode } from '@/components/atoms';
import { AmountInput, Field } from '@/components/molecules';
import { Sheet } from '@/components/organisms';
import { recordCardStatement } from '@/lib/actions/cards';
import { metricsKeys } from '@/lib/metrics-keys';
import type { CardCycleRow } from '@/lib/card-payment';

export interface CardStatementSheetProps {
  open: boolean;
  onClose: () => void;
  cardName: string;
  cycle: CardCycleRow;
  currencies: { primary: string; secondary: string | null };
}

const dateLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'long' }).format(new Date(y, m - 1, d));
};

/**
 * "Registrar corte" (doc 09 §4.2): the minimum payment, which only the bank knows, and the
 * statement balance when the bank's differs from the one computed from the history. Both
 * optional; what is left empty keeps its value.
 */
export function CardStatementSheet(props: CardStatementSheetProps) {
  if (!props.open) return null;
  return <CardStatementSheetBody {...props} />;
}

function CardStatementSheetBody({ onClose, cardName, cycle, currencies }: CardStatementSheetProps) {
  const queryClient = useQueryClient();
  const hasSecondary = Boolean(cycle.secondary_id && currencies.secondary);
  const initial = (value: number | null) => (value !== null && value !== undefined ? String(value) : '');

  const [minPrimary, setMinPrimary] = useState(() => initial(cycle.minimum_payment_primary));
  const [minSecondary, setMinSecondary] = useState(() => initial(cycle.minimum_payment_secondary));
  // A balance already taken from the bank is shown to correct; a computed one is only a hint.
  const fromBank = cycle.statement_source === 'bank';
  const [stPrimary, setStPrimary] = useState(() => (fromBank ? initial(cycle.statement_balance_primary) : ''));
  const [stSecondary, setStSecondary] = useState(() => (fromBank ? initial(cycle.statement_balance_secondary) : ''));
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
      toast.success('Corte registrado');
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'No se pudo guardar.'),
  });

  const primary = currencies.primary as CurrencyCode;
  const secondary = (currencies.secondary ?? 'USD') as CurrencyCode;
  const computedHint = (value: number | null, currency: CurrencyCode) =>
    fromBank
      ? undefined
      : `Opcional. Si lo dejas vacío usamos ${formatMoney(Number(value) || 0, { currency })}, calculado de tus movimientos.`;

  return (
    <Sheet
      open
      onClose={onClose}
      title="Registrar corte"
      description={`${cardName} · corte del ${cycle.last_cutoff ? dateLabel(cycle.last_cutoff) : ''}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            Cancelar
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="small text-ink-2">Cópialos de tu estado de cuenta.</p>

        <Field label={`Pago mínimo ${primary}`} htmlFor="st-min-primary">
          <AmountInput id="st-min-primary" currency={primary} value={minPrimary} onChange={setMinPrimary} />
        </Field>
        {hasSecondary ? (
          <Field label={`Pago mínimo ${secondary}`} htmlFor="st-min-secondary">
            <AmountInput id="st-min-secondary" currency={secondary} value={minSecondary} onChange={setMinSecondary} />
          </Field>
        ) : null}

        <Field
          label={`Balance al corte ${primary}`}
          htmlFor="st-balance-primary"
          hint={computedHint(cycle.statement_balance_primary, primary)}
        >
          <AmountInput id="st-balance-primary" currency={primary} value={stPrimary} onChange={setStPrimary} />
        </Field>
        {hasSecondary ? (
          <Field
            label={`Balance al corte ${secondary}`}
            htmlFor="st-balance-secondary"
            hint={computedHint(cycle.statement_balance_secondary, secondary)}
          >
            <AmountInput id="st-balance-secondary" currency={secondary} value={stSecondary} onChange={setStSecondary} />
          </Field>
        ) : null}

        {error ? (
          <p role="alert" className="small text-debit">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
