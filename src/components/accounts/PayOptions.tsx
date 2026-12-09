'use client';

import { useTranslations } from 'next-intl';
import { Segmented } from '@/components/molecules';
import type { PayChoice, PayOptionView } from '@/lib/card-payment';

export interface PayOptionsProps {
  options: PayOptionView[];
  value: PayChoice;
  onChange: (next: PayChoice) => void;
  className?: string;
  'data-testid'?: string;
}

/**
 * «Mínimo · Al corte · Todo»: the one block «Pagar» and «Nuevo movimiento» share to pay a card.
 * An option the app does not know (no minimum recorded, nothing left) cannot be chosen.
 */
export function PayOptions({ options, value, onChange, className, 'data-testid': testId }: PayOptionsProps) {
  const t = useTranslations('pay');
  return (
    <Segmented<PayChoice>
      data-testid={testId}
      aria-label={t('howMuch')}
      fullWidth
      size="sm"
      className={className}
      value={value}
      onChange={onChange}
      options={options.map((o) => ({
        value: o.option,
        label: t(`options.${o.option}`),
        disabled: o.amount === null,
      }))}
    />
  );
}
