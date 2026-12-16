'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Pencil, Repeat } from 'lucide-react';
import { Button, Money, Skeleton, Switch, toast, type CurrencyCode } from '@/components/atoms';
import { Sheet } from '@/components/organisms';
import { useAccounts } from '@/hooks/useCatalogs';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  useEndSchedule,
  usePauseSchedule,
  useScheduleNextDates,
  useScheduleOccurrences,
  useSkipDate,
  useTodayRd,
} from '@/hooks/useSchedules';
import { ruleDatesInput, type ScheduleRule } from '@/lib/schedules';
import { cn } from '@/lib/utils';
import { useModalStore } from '@/store/useModalStore';
import { ScheduleParts } from './ScheduleParts';
import { useRuleText } from './useRuleText';

/**
 * One rule (approved scenarios «Detalle de una programación»): the amount, the rule in a sentence,
 * its next five dates (a tap skips that date, another brings it back), Pausar, Editar, Terminar and
 * what already happened. On a computer it opens at the side, on a phone from the bottom.
 */
export function ScheduleSheet({
  rule,
  onClose,
  onEnded,
}: {
  rule: ScheduleRule | null;
  onClose: () => void;
  onEnded: () => void;
}) {
  // While the sheet closes it keeps showing the rule it had.
  const [shown, setShown] = useState<ScheduleRule | null>(rule);
  if (rule && rule !== shown) setShown(rule);
  const wide = useMediaQuery('(min-width: 768px)');
  const text = useRuleText();
  return (
    <Sheet
      open={rule !== null}
      onClose={onClose}
      title={shown ? text.name(shown) : undefined}
      side={wide ? 'right' : 'bottom'}
      size="md"
    >
      {shown ? <ScheduleDetail rule={shown} onEnded={onEnded} /> : null}
    </Sheet>
  );
}

function ScheduleDetail({ rule, onEnded }: { rule: ScheduleRule; onEnded: () => void }) {
  const t = useTranslations('movements.scheduled.sheet');
  const text = useRuleText();
  const today = useTodayRd();
  const { data: accounts = [] } = useAccounts();
  const account = accounts.find((a) => a.id === rule.account_id);
  const destination = accounts.find((a) => a.id === rule.transfer_to_account_id);
  const currency = (account?.currency ?? 'DOP') as CurrencyCode;
  const paused = rule.paused_at !== null;

  const datesInput = ruleDatesInput(rule);
  const { data: loadedDates, isError: datesFailed } = useScheduleNextDates(datesInput);
  // A rule with no dates left asks for none. Placeholders only while the dates load: once they are
  // here (or failed) only real dates show, so a rule that ends soon leaves no empty boxes.
  const dates = datesInput === null ? [] : loadedDates;
  const datesLoading = dates === undefined && !datesFailed;
  const { data: occurrences = [] } = useScheduleOccurrences(rule.id);
  const statusOf = new Map(occurrences.map((o) => [o.due_date, o.status]));
  const past = occurrences.filter((o) => o.due_date < today).slice(0, 5);

  const skip = useSkipDate();
  const pause = usePauseSchedule();
  const end = useEndSchedule();
  const openModal = useModalStore((s) => s.openModal);

  const toggleDate = (date: string, skipped: boolean) =>
    skip.mutate(
      { id: rule.id, date, skipped },
      { onError: (error) => toast.error(t('notSaved'), { description: error.message }) },
    );

  // An ended rule leaves the list and closes this sheet before the write settles, so what follows
  // hangs from the promise: callbacks given to mutate() do not run once the sheet is gone.
  const setEnded = async (ended: boolean) => {
    try {
      await end.mutateAsync({ id: rule.id, ended });
    } catch (error) {
      toast.error(t('notSaved'), { description: (error as Error).message });
      return;
    }
    if (!ended) return;
    onEnded();
    toast.success(t('ended', { name: text.name(rule) }), {
      action: { label: t('undo'), onClick: () => void setEnded(false) },
    });
  };

  const skippedAhead = (dates ?? []).filter((d) => statusOf.get(d) === 'skipped');

  return (
    <div data-testid="schedule-sheet" data-schedule-id={rule.id} data-state={paused ? 'paused' : 'active'} className="flex flex-col gap-6 pb-2">
      <div className="flex flex-col gap-1">
        <Money
          value={rule.amount}
          currency={currency}
          size="xl"
          tone={paused ? 'muted' : rule.type === 'income' ? 'income' : 'default'}
          sign={rule.type === 'income' ? 'positive' : rule.type === 'expense' ? 'negative' : 'none'}
        />
        <p className="body text-ink">
          {text.repeat(rule)}. {t(`modes.${rule.mode}`)}.
        </p>
        <p className="small text-ink-2">
          {destination && account
            ? t('to', { from: account.name, to: destination.name })
            : account
              ? t('account', { account: account.name })
              : null}
        </p>
      </div>

      {rule.items.length > 0 ? (
        <section aria-labelledby="schedule-parts" className="flex flex-col gap-1">
          <h3 id="schedule-parts" className="label text-ink-2">
            {t('parts')}
          </h3>
          <ScheduleParts parts={rule.items} currency={currency} testId="schedule-parts" />
        </section>
      ) : null}

      <section aria-labelledby="schedule-dates" className="flex flex-col gap-2">
        <div className="flex flex-col">
          <h3 id="schedule-dates" className="label text-ink-2">
            {t('nextDates')}
          </h3>
          {dates?.length !== 0 ? <span className="small text-ink-2">{t('skipHint')}</span> : null}
        </div>
        {dates?.length === 0 ? (
          <p data-testid="schedule-no-dates" className="small text-ink-2">
            {t('noDates')}
          </p>
        ) : null}
        <ol className="flex flex-wrap gap-1.5">
          {(datesLoading ? Array.from({ length: 5 }, () => undefined) : (dates ?? [])).map((date, i) => {
            if (!date) {
              return (
                <li key={i} aria-hidden>
                  <Skeleton className="h-9 w-24 rounded-chip" />
                </li>
              );
            }
            const status = statusOf.get(date);
            const skipped = status === 'skipped';
            const settled = status === 'recorded' || status === 'pending';
            return (
              <li key={i}>
                <button
                  type="button"
                  data-testid={`schedule-date-${i}`}
                  data-date={date}
                  data-state={skipped ? 'skipped' : (status ?? 'planned')}
                  aria-pressed={skipped}
                  aria-label={skipped ? t('unskip', { date: text.date(date) }) : t('skip', { date: text.date(date) })}
                  disabled={settled || skip.isPending}
                  onClick={() => toggleDate(date, !skipped)}
                  className={cn(
                    'inline-flex h-9 items-center rounded-chip px-3 small tabular-nums transition-colors duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                    skipped ? 'bg-surface-sunk text-ink-2 line-through' : 'bg-surface-sunk text-ink hover:bg-line',
                    date === today && !skipped && 'bg-ink text-canvas hover:bg-ink',
                  )}
                >
                  {text.date(date)}
                </button>
              </li>
            );
          })}
        </ol>
        <div aria-live="polite" className="flex flex-col gap-1">
          {datesFailed ? <span className="small text-ink-2">{t('loadFailed')}</span> : null}
          {skippedAhead.map((date) => (
            <span key={date} data-testid="schedule-skipped-note" className="small flex items-center gap-2 text-ink-2">
              {t('skipped', { date: text.date(date) })}
              <button
                type="button"
                data-testid="schedule-unskip"
                onClick={() => toggleDate(date, false)}
                className="small text-ink underline underline-offset-4 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                {t('undo')}
              </button>
            </span>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3 border-t border-line pt-4">
        <div className="flex items-center justify-between gap-3">
          <label id="schedule-pause-label" className="body text-ink">
            {t('pause')}
          </label>
          <span data-testid="schedule-pause" data-state={paused ? 'on' : 'off'}>
            <Switch
              aria-labelledby="schedule-pause-label"
              checked={paused}
              disabled={pause.isPending}
              onCheckedChange={(next) =>
                pause.mutate(
                  { id: rule.id, paused: next },
                  { onError: (error) => toast.error(t('notSaved'), { description: error.message }) },
                )
              }
            />
          </span>
        </div>
        {paused ? <p className="small text-ink-2">{t('pausedNote')}</p> : null}
        <div className="grid grid-cols-2 gap-2.5">
          <Button
            type="button"
            variant="secondary"
            data-testid="schedule-edit"
            leftIcon={<Pencil size={14} strokeWidth={2} />}
            onClick={() => openModal('transaction', { editSchedule: rule })}
          >
            {t('edit')}
          </Button>
          {/* Ending keeps what was recorded and can be undone: never a red button. */}
          <Button type="button" variant="secondary" data-testid="schedule-end" loading={end.isPending} onClick={() => void setEnded(true)}>
            {t('end')}
          </Button>
        </div>
      </section>

      <section aria-labelledby="schedule-history" className="flex flex-col gap-2 border-t border-line pt-4">
        <h3 id="schedule-history" className="label text-ink-2">
          {t('history')}
        </h3>
        {past.length === 0 ? (
          <p className="small text-ink-2">{t('historyEmpty')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {past.map((o) => (
              <li key={o.id} data-testid="schedule-history-row" data-state={o.status} className="flex items-center justify-between gap-3 small">
                <span className="flex items-center gap-1.5 text-ink">
                  <Repeat size={12} strokeWidth={2} aria-hidden className="text-ink-2" />
                  {text.date(o.due_date)}
                </span>
                <span className={cn(o.status === 'skipped' ? 'text-ink-2 line-through' : 'text-ink-2')}>{t(`status.${o.status}`)}</span>
                <Money value={o.amount ?? rule.amount} currency={currency} size="small" tone="muted" />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
