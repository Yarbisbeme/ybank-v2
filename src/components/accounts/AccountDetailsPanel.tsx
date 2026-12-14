'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { EditCreateAccount } from '@/types';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { Field, TextInput } from '@/components/molecules';

export interface AccountDetailsPanelProps {
  data: EditCreateAccount;
  onChange: (patch: Partial<EditCreateAccount>) => void;
  isEditing: boolean;
}

const dayFrom = (raw: string): number | null => {
  const digits = raw.replace(/\D/g, '');
  return digits === '' ? null : Math.min(Math.max(parseInt(digits, 10), 1), 31);
};

/**
 * Credit card cutoff and payoff days, side by side. The payoff hint spans both columns below them,
 * so the two fields keep the same height (balanced columns, maquetas/formulario-por-tipo).
 */
export function CreditDaysFields({ data, onChange }: Omit<AccountDetailsPanelProps, 'isEditing'>) {
  const t = useTranslations('accountForm');
  return (
    <div className="flex flex-col gap-1.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label={t('cutoffDay')} htmlFor="acc-cutoff-day">
          <TextInput
            id="acc-cutoff-day"
            inputMode="numeric"
            maxLength={2}
            value={data.cutoff_day ? String(data.cutoff_day) : ''}
            placeholder={t('cutoffPlaceholder')}
            onChange={(e) => onChange({ cutoff_day: dayFrom(e.target.value) })}
          />
        </Field>
        <Field label={t('payoffDay')} htmlFor="acc-payoff-day">
          <TextInput
            id="acc-payoff-day"
            inputMode="numeric"
            maxLength={2}
            aria-describedby="acc-payoff-hint"
            value={data.payoff_day ? String(data.payoff_day) : ''}
            placeholder={t('payoffPlaceholder')}
            onChange={(e) => onChange({ payoff_day: dayFrom(e.target.value) })}
          />
        </Field>
      </div>
      <p id="acc-payoff-hint" className="small text-ink-2">
        {t('payoffHint')}
      </p>
    </div>
  );
}

/** Read-only audit timestamps of a saved account. */
export default function AccountDetailsPanel({ data, isEditing }: AccountDetailsPanelProps) {
  const t = useTranslations('accountForm');
  const locale = useLocale() as Locale;

  if (!(isEditing && data.created_at && data.updated_at)) {
    return null;
  }

  return (
    <div className="grid grid-cols-2 gap-4 border-t border-line pt-3">
      <div>
        <p className="caption text-ink-2">{t('created')}</p>
        <p className="small text-ink tabular-nums">
          {new Date(data.created_at).toLocaleDateString(INTL_LOCALE[locale])}
        </p>
      </div>
      <div>
        <p className="caption text-ink-2">{t('updated')}</p>
        <p className="small text-ink tabular-nums">
          {new Date(data.updated_at).toLocaleDateString(INTL_LOCALE[locale])}
        </p>
      </div>
    </div>
  );
}
