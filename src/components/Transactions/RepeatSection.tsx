'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChangedValue, Skeleton } from '@/components/atoms';
import { DatePicker, Field, Segmented, TextInput } from '@/components/molecules';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';
import { cn } from '@/lib/utils';
import {
  ISO_WEEKDAYS,
  REPEAT_FREQUENCIES,
  REPEAT_TEST_IDS,
  repeatNotes,
  repeatProblem,
  repeatRule,
  type DueMode,
  type IsoWeekday,
  type RepeatFrequency,
  type RepeatState,
} from '@/lib/schedule-form';
import { useScheduleNextDates } from '@/hooks/useSchedules';

export interface RepeatSectionProps {
  repeat: RepeatState;
  dueMode: DueMode;
  today: string;
  onFrequencyChange: (next: RepeatFrequency) => void;
  onToggleWeekday: (day: IsoWeekday) => void;
  onMonthDayChange: (day: number) => void;
  onEndsOnChange: (date: string | null) => void;
  onDueModeChange: (mode: DueMode) => void;
}

/**
 * Opens and closes its space instead of appearing or vanishing at once (approved scenario: «nada
 * aparece ni desaparece de golpe»). The content stays while it closes, so nothing blinks; the
 * height only animates after a change the person made, never on the first paint.
 */
function Reveal({ open, children }: { open: boolean; children: React.ReactNode }) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  // Derived during render: the first paint never animates, any later open or close does.
  const [seen, setSeen] = useState({ open, touched: false });
  if (seen.open !== open) setSeen({ open, touched: true });
  const touched = seen.touched;

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(Math.round(el.getBoundingClientRect().height)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-testid="form-repeat-reveal"
      data-motion={!touched ? 'none' : open ? 'enter' : 'collapse'}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      style={{ height: open ? height : 0 }}
      className={cn(
        'overflow-hidden',
        touched && 'transition-[height] duration-250 ease-[var(--ease-standard)] motion-reduce:transition-none',
      )}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}

function sameRepeat(a: RepeatState, b: RepeatState) {
  return (
    a.frequency === b.frequency &&
    a.monthDay === b.monthDay &&
    a.startsOn === b.startsOn &&
    a.endsOn === b.endsOn &&
    a.weekdays.join() === b.weekdays.join()
  );
}

function useDayFormats(locale: Locale) {
  const tag = INTL_LOCALE[locale];
  return {
    weekday: new Intl.DateTimeFormat(tag, { weekday: 'short', timeZone: 'UTC' }),
    date: new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
  };
}

// 2026-11-30 was a Monday: ISO weekday n is that date plus n - 1 days.
const weekdayDate = (day: IsoWeekday) => new Date(Date.UTC(2026, 10, 29 + day));
const dayDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/**
 * «Se repite» in the + form (docs/propuestas/movimientos-programados.md §2): how often, which
 * days, the next five dates from the database and what happens on the day.
 */
export function RepeatSection({
  repeat,
  dueMode,
  today,
  onFrequencyChange,
  onToggleWeekday,
  onMonthDayChange,
  onEndsOnChange,
  onDueModeChange,
}: RepeatSectionProps) {
  const t = useTranslations('movementForm.repeat');
  const locale = useLocale() as Locale;
  const formats = useDayFormats(locale);
  const open = repeat.frequency !== 'none';

  // While it closes, the section keeps showing the last frequency instead of going blank.
  const [shown, setShown] = useState<RepeatState>(repeat);
  if (open && !sameRepeat(shown, repeat)) setShown(repeat);
  const view = open ? repeat : shown;

  const problem = open ? repeatProblem(repeat) : null;
  const rule = open && !problem ? repeatRule(repeat) : null;
  const { data: dates, isError, isPending, refetch, isFetching } = useScheduleNextDates(rule);
  // Placeholders mean «the dates are coming»: they show only while they are, never after a failure.
  const waiting = rule !== null && isPending && !isError;
  const failed = rule !== null && isError && !dates;
  const notes = repeatNotes(view, today);
  const pickDays = view.frequency === 'daily' || view.frequency === 'weekly';

  return (
    <div data-testid="form-repeat" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span id="form-repeat-label" className="label text-ink-2">
          {t('label')}
        </span>
        <Segmented<RepeatFrequency>
          aria-label={t('label')}
          size="sm"
          fullWidth
          value={repeat.frequency}
          onChange={onFrequencyChange}
          options={REPEAT_FREQUENCIES.map((value) => ({
            value,
            label: t(`options.${value}`),
            testId: REPEAT_TEST_IDS[value],
          }))}
        />
      </div>

      <Reveal open={open}>
        <div className="flex flex-col gap-4 pt-1">
          {pickDays ? (
            <div className="flex flex-col gap-1.5">
              <span className="label text-ink-2">
                {view.frequency === 'weekly' ? t('weekday') : t('weekdays')}
              </span>
              <div
                role="group"
                aria-label={view.frequency === 'weekly' ? t('weekday') : t('weekdays')}
                className="grid grid-cols-7 gap-1"
              >
                {ISO_WEEKDAYS.map((day) => {
                  const on = view.weekdays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      data-testid={`form-weekday-${day}`}
                      aria-pressed={on}
                      onClick={() => onToggleWeekday(day)}
                      className={cn(
                        'h-9 rounded-chip label transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                        on ? 'bg-ink text-canvas' : 'bg-surface-sunk text-ink-2 hover:text-ink',
                      )}
                    >
                      {formats.weekday.format(weekdayDate(day)).replace('.', '')}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {view.frequency === 'monthly' ? (
            <Field label={t('monthDay')} htmlFor="form-month-day" className="max-w-40">
              <TextInput
                id="form-month-day"
                data-testid="form-month-day"
                inputMode="numeric"
                value={Number.isFinite(view.monthDay) && view.monthDay > 0 ? String(view.monthDay) : ''}
                invalid={problem === 'monthDay'}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                  onMonthDayChange(digits ? Number(digits) : 0);
                }}
              />
            </Field>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <span className="label text-ink-2">{t('nextDates')}</span>
            <ol
              data-testid="form-next-dates"
              aria-busy={isPending && rule !== null ? true : undefined}
              className="flex flex-wrap gap-1.5"
            >
              {failed ? (
                <li
                  data-testid="form-next-dates-failed"
                  className="y2-row-enter flex min-h-7 items-center gap-3 small text-ink-2"
                >
                  <span>{t('datesFailed')}</span>
                  <button
                    type="button"
                    data-testid="form-next-dates-retry"
                    disabled={isFetching}
                    onClick={() => void refetch()}
                    className="rounded-chip px-2 py-1 small font-medium text-ink underline underline-offset-4 hover:bg-surface-sunk disabled:opacity-50 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                  >
                    {t('datesRetry')}
                  </button>
                </li>
              ) : null}
              {failed || (!waiting && !dates) ? null : Array.from({ length: 5 }, (_, i) => {
                const date = dates?.[i];
                if (!date || problem) {
                  // Five places are always kept, so the dates arriving never move what is below.
                  return (
                    <li key={i} aria-hidden>
                      <Skeleton className="h-7 w-24 rounded-chip" />
                    </li>
                  );
                }
                const isToday = date === today;
                return (
                  <li
                    key={i}
                    data-testid={`form-next-date-${i}`}
                    data-date={date}
                    data-today={isToday || undefined}
                    className={cn(
                      'inline-flex h-7 items-center rounded-chip px-2.5 small tabular-nums',
                      isToday ? 'bg-ink text-canvas' : 'bg-surface-sunk text-ink',
                    )}
                  >
                    <ChangedValue value={date}>
                      {formats.date.format(dayDate(date)).replace(/\./g, '')}
                      {isToday ? <span className="ml-1 font-semibold">{t('today')}</span> : null}
                    </ChangedValue>
                  </li>
                );
              })}
            </ol>
            <div aria-live="polite" className="flex flex-col gap-0.5 small text-ink-2">
              {problem ? (
                <span id="form-repeat-problem" data-testid="form-repeat-problem" className="text-debit">
                  {t(`problems.${problem}`)}
                </span>
              ) : dates && dates.length === 0 ? (
                <span>{t('noDates')}</span>
              ) : null}
              {notes.map((note) => (
                <span key={note} data-testid={`form-repeat-note-${note}`}>
                  {t(`notes.${note}`)}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <span className="label text-ink-2">{t('dueMode')}</span>
              <Segmented<DueMode>
                aria-label={t('dueMode')}
                size="sm"
                fullWidth
                value={dueMode}
                onChange={onDueModeChange}
                options={(['ask', 'auto'] as const).map((value) => ({
                  value,
                  label: t(`dueModes.${value}`),
                  testId: `form-due-mode-${value}`,
                }))}
              />
              <span className="small text-ink-2">{t(`dueModeHint.${dueMode}`)}</span>
            </div>

            <Field label={t('ends')} htmlFor="form-repeat-end-date">
              <div data-testid="form-repeat-end">
                <DatePicker
                  id="form-repeat-end-date"
                  mode="single"
                  value={view.endsOn}
                  placeholder={t('endsPlaceholder')}
                  onChange={onEndsOnChange}
                />
              </div>
            </Field>
          </div>
        </div>
      </Reveal>
    </div>
  );
}
