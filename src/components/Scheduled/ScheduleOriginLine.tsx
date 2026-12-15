'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronRight, Repeat } from 'lucide-react';
import { useScheduleOfTransaction } from '@/hooks/useSchedules';
import { useRuleText } from './useRuleText';

/**
 * «Viene de …» in a movement's detail: the rule that recorded it, and a way to that rule on
 * Programados. It takes no room until the rule is known, and none at all for a hand-made movement.
 */
export function ScheduleOriginLine({ transactionId }: { transactionId: string | null }) {
  const t = useTranslations('movements.scheduled.origin');
  const text = useRuleText();
  const { data: rule } = useScheduleOfTransaction(transactionId);
  if (!rule) return null;

  const name = text.name(rule);
  const repeat = text.repeat(rule);

  if (rule.ended_at) {
    return (
      <p
        data-testid="move-from-schedule"
        data-schedule-id={rule.id}
        data-ended="true"
        className="flex items-center gap-2 small text-ink-2"
      >
        <Repeat size={14} strokeWidth={2} aria-hidden className="shrink-0" />
        {t('ended', { name })}
      </p>
    );
  }

  return (
    <Link
      href={`/transactions/scheduled?regla=${rule.id}`}
      data-testid="move-from-schedule"
      data-schedule-id={rule.id}
      className="flex min-h-11 items-center gap-2 rounded-control border border-line px-3 py-2 text-ink hover:bg-surface-sunk focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      <Repeat size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="small text-ink truncate">{t('from', { name })}</span>
        <span className="label text-ink-2 truncate">{repeat}</span>
      </span>
      <ChevronRight size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
    </Link>
  );
}
