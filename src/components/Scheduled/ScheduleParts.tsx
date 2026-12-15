'use client';

import { useTranslations } from 'next-intl';
import { Money, type CurrencyCode } from '@/components/atoms';
import type { ScheduleItem } from '@/lib/schedules';
import { useRuleText } from './useRuleText';

/**
 * The items of a split rule or of one of its days, read only (approved «Regla con desglose»): what
 * each is, its category and its amount. The total above is their sum.
 */
export function ScheduleParts({
  parts,
  currency,
  testId,
}: {
  parts: ScheduleItem[];
  currency: CurrencyCode;
  testId: string;
}) {
  const t = useTranslations('movements.scheduled.sheet');
  const text = useRuleText();
  return (
    <ul data-testid={testId} data-count={parts.length} className="flex flex-col">
      {parts.map((part, i) => {
        const category = text.category(part.category_id);
        return (
          <li
            key={`${i}-${part.name}`}
            data-testid={`${testId}-${i}`}
            className="flex items-center justify-between gap-3 border-b border-line py-1.5 last:border-b-0 small"
          >
            <span className="min-w-0 flex flex-col">
              <span className="truncate text-ink">{part.name.trim() || category || t('noCategory')}</span>
              {part.name.trim() ? <span className="truncate text-ink-2">{category ?? t('noCategory')}</span> : null}
            </span>
            <Money value={part.amount} currency={currency} size="small" tone="default" />
          </li>
        );
      })}
    </ul>
  );
}
