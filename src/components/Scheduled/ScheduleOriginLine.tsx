'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight, Repeat } from 'lucide-react';
import { useScheduleOfTransaction } from '@/hooks/useSchedules';
import { useRuleText } from './useRuleText';

const LINE = 'flex min-h-11 items-center gap-2.5 small';

/**
 * Printed on the receipt of a movement recorded by a rule: how often it repeats, and the way to that
 * rule on Programados. Its room is there from the start, so nothing moves when the rule is known.
 */
export function ScheduleOriginLine({ transactionId }: { transactionId: string | null }) {
  const t = useTranslations('movements.scheduled.origin');
  const locale = useLocale();
  const text = useRuleText();
  const { data: rule } = useScheduleOfTransaction(transactionId);
  if (!rule) return <div aria-hidden="true" className="min-h-11" />;

  if (rule.ended_at) {
    return (
      <p
        data-testid="move-from-schedule"
        data-schedule-id={rule.id}
        data-ended="true"
        className={`${LINE} text-ink-2`}
      >
        <Repeat size={16} strokeWidth={2} aria-hidden className="shrink-0" />
        {t('ended', { name: text.name(rule) })}
      </p>
    );
  }

  const repeat = text.repeat(rule);

  return (
    <Link
      href={`/transactions/scheduled?regla=${rule.id}`}
      data-testid="move-from-schedule"
      data-schedule-id={rule.id}
      className={`${LINE} rounded-control text-ink focus-visible:outline-2 focus-visible:outline-action`}
    >
      <Repeat size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
      <span className="min-w-0 flex-1">
        {/* In Spanish it goes on mid-sentence: «Se repite todos los días». */}
        {t('repeats', { repeat: locale === 'es' ? repeat.charAt(0).toLowerCase() + repeat.slice(1) : repeat })}
      </span>
      <ChevronRight size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
    </Link>
  );
}
