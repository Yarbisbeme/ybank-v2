'use client';

import type { EditCreateAccount } from '@/types';
import { Field, TextInput } from '@/components/molecules';

export interface AccountDetailsPanelProps {
  data: EditCreateAccount;
  onChange: (patch: Partial<EditCreateAccount>) => void;
  isEditing: boolean;
}

/** Supplementary credit card settings and read-only audit timestamps. */
export default function AccountDetailsPanel({
  data,
  onChange,
  isEditing,
}: AccountDetailsPanelProps) {
  const isCreditCard = data.type === 'credit_card';

  const dayFrom = (raw: string): number | null => {
    const digits = raw.replace(/\D/g, '');
    return digits === '' ? null : Math.min(Math.max(parseInt(digits, 10), 1), 31);
  };

  if (!isCreditCard && !(isEditing && data.created_at && data.updated_at)) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4">
      {isCreditCard ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* The limit lives next to the available balance in the main form. */}
          <Field label="Día de corte (1–31)" htmlFor="acc-cutoff-day">
            <TextInput
              id="acc-cutoff-day"
              inputMode="numeric"
              maxLength={2}
              value={data.cutoff_day ? String(data.cutoff_day) : ''}
              placeholder="Ej. 15"
              onChange={(e) => onChange({ cutoff_day: dayFrom(e.target.value) })}
            />
          </Field>
          <Field
            label="Día límite de pago (1–31)"
            htmlFor="acc-payoff-day"
            hint="El mismo cada mes. Con el corte, te avisamos cuándo pagar."
          >
            <TextInput
              id="acc-payoff-day"
              inputMode="numeric"
              maxLength={2}
              value={data.payoff_day ? String(data.payoff_day) : ''}
              placeholder="Ej. 5"
              onChange={(e) => onChange({ payoff_day: dayFrom(e.target.value) })}
            />
          </Field>
        </div>
      ) : null}

      {isEditing && data.created_at && data.updated_at ? (
        <div className="grid grid-cols-2 gap-4 border-t border-line pt-3">
          <div>
            <p className="nav text-ink-2">Creada</p>
            <p className="small text-ink tabular-nums">
              {new Date(data.created_at).toLocaleDateString('es-DO')}
            </p>
          </div>
          <div>
            <p className="nav text-ink-2">Actualizada</p>
            <p className="small text-ink tabular-nums">
              {new Date(data.updated_at).toLocaleDateString('es-DO')}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
