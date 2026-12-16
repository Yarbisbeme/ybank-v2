'use client';

import { useTranslations } from 'next-intl';
import { Segmented } from '@/components/molecules';
import { TOUCH_AREA } from '@/components/atoms';
import type { PayChoice, PayOptionView } from '@/lib/card-payment';

export interface PayOptionsProps {
  options: PayOptionView[];
  value: PayChoice;
  onChange: (next: PayChoice) => void;
  /** Where the cutoff can be noted right here («Pagar» in Cuentas), the line offers «Anotar». */
  onNoteStatement?: () => void;
  className?: string;
  'data-testid'?: string;
}

// The link is small text; TOUCH_AREA gives it a 44 px target on touch screens.
const LINK_CLASSES = `${TOUCH_AREA} relative small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`;

/**
 * «Mínimo · Al corte · Todo»: the one block «Pagar» and «Nuevo movimiento» share to pay a card.
 * An option the app does not know (no minimum recorded, nothing left) cannot be chosen; when the
 * cutoff itself is unknown (doc 09 K1) a line says why «Al corte» is off.
 */
export function PayOptions({ options, value, onChange, onNoteStatement, className, 'data-testid': testId }: PayOptionsProps) {
  const t = useTranslations('pay');
  const statementUnknown = options.some((o) => o.option === 'statement' && o.unknown);
  return (
    <div className={className}>
      <Segmented<PayChoice>
        data-testid={testId}
        aria-label={t('howMuch')}
        fullWidth
        size="sm"
        value={value}
        onChange={onChange}
        options={options.map((o) => ({
          value: o.option,
          label: t(`options.${o.option}`),
          disabled: o.amount === null,
        }))}
      />
      {statementUnknown ? (
        <p className="small text-ink-2 mt-2" data-testid="pay-statement-unknown">
          {t('statementUnknown')}
          {onNoteStatement ? (
            <>
              {' '}
              <button type="button" data-testid="pay-note-statement" onClick={onNoteStatement} className={LINK_CLASSES}>
                {t('noteStatement')}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
