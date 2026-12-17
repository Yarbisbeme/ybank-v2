'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AchievementBadge, TOUCH_AREA } from '@/components/atoms';
import { START_APP_TOUR_EVENT, startFocus } from '@/components/organisms/app-tour';
import { useGettingStarted } from '@/hooks/useGettingStarted';
import type { GettingStartedStep } from '@/lib/getting-started';
import { cn } from '@/lib/utils';

/**
 * Inicio, "Primeros pasos" (owner 2026-12-09): four steps that make YBank fill itself. Each row is
 * two controls side by side: the circle is a checkbox (tick by hand, tap again to untick, no toast)
 * and the rest is the door to the exact control ("Muéstrame"). A step done for real has no checkbox
 * and says what happened; one ticked by hand says so. Plain lines on the canvas, no box. Only a
 * change animates (done since the last visit, or ticked now); nothing moves on load.
 */
export function GettingStarted() {
  const t = useTranslations('gettingStarted');
  const { view, setHidden, setMark } = useGettingStarted();
  // The last hand toggle, so its circle animates now (n restarts the animation on every tap).
  const [toggled, setToggled] = useState<{ id: GettingStartedStep; on: boolean; n: number } | null>(null);

  // "Ver la guía" in Ajustes brings the list back.
  useEffect(() => {
    const show = () => setHidden(false);
    window.addEventListener(START_APP_TOUR_EVENT, show);
    return () => window.removeEventListener(START_APP_TOUR_EVENT, show);
  }, [setHidden]);

  if (view.kind === 'none') return null;

  if (view.kind === 'all-done') {
    return (
      <section
        aria-label={t('title')}
        data-testid="getting-started-done"
        className="flex items-center gap-3 border-b border-line py-4"
      >
        <AchievementBadge label={t('doneBadge')} />
        <p className="body text-ink flex-1">{t('allDone')}</p>
        <button
          type="button"
          onClick={() => setHidden(true)}
          className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          {t('close')}
        </button>
      </section>
    );
  }

  const hide = () => {
    setHidden(true);
    toast(t('hiddenToast'), { action: { label: t('undo'), onClick: () => setHidden(false) } });
  };

  const toggle = (id: GettingStartedStep, on: boolean) => {
    setToggled((prev) => ({ id, on, n: (prev?.n ?? 0) + 1 }));
    setMark({ id, on }).catch((error: unknown) => {
      setToggled(null);
      toast.error(t(on ? 'markFailed' : 'unmarkFailed', { title: t(`steps.${id}.title`) }), {
        description: error instanceof Error ? error.message : undefined,
        testId: `getting-started-${on ? 'mark' : 'unmark'}-failed-${id}`,
      });
    });
  };

  return (
    <section
      aria-label={t('title')}
      data-testid="getting-started"
      data-tour="getting-started"
      className="border-b border-line py-6 md:py-0 md:pb-2 md:grid md:grid-cols-[260px_minmax(0,1fr)] md:gap-10"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 md:flex-col md:flex-nowrap md:items-start md:justify-start mb-2 md:mb-0">
        <h2 className="title text-ink">{t('title')}</h2>
        <p className="small text-ink-2 w-full order-3 md:order-none">{t('body')}</p>
        <div className="flex items-center gap-2.5 w-full order-4 md:order-none mt-1">
          <span
            key={toggled?.on ? toggled.n : 'count'}
            data-testid="getting-started-count"
            data-done={view.doneCount}
            data-total={view.total}
            className={cn(
              'label text-ink tabular-nums rounded-chip',
              (view.justDone.length > 0 || toggled?.on) && 'motion-safe:animate-[y2-count-flash_900ms_var(--ease-standard)]',
            )}
          >
            {t('progress', { done: view.doneCount, total: view.total })}
          </span>
          <span className="grid flex-1 max-w-36 grid-cols-4 gap-1" aria-hidden>
            {view.steps.map((s, i) => (
              <i key={s.id} className={cn('block h-[3px] rounded-chip', i < view.doneCount ? 'bg-ink' : 'bg-line-strong')} />
            ))}
          </span>
        </div>
        <button
          type="button"
          data-testid="getting-started-hide"
          onClick={hide}
          className={`${TOUCH_AREA} relative small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink cursor-pointer rounded-chip order-2 md:order-none md:mt-1.5 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2`}
        >
          {t('hide')}
        </button>
      </div>

      <ol className="flex flex-col">
        {view.steps.map(({ id, done, how }) => {
          const isNext = id === view.next;
          const title = t(`steps.${id}.title`);
          const mine = toggled?.id === id ? toggled : null;
          const animate = done
            ? (view.justDone.includes(id) && !mine) || mine?.on
              ? 'motion-safe:animate-[y2-step-pop_300ms_var(--ease-standard)]'
              : null
            : mine && !mine.on
              ? 'motion-safe:animate-[y2-step-lift_200ms_var(--ease-standard)]'
              : null;
          const circle = (
            <span
              key={mine ? mine.n : 'mark'}
              className={cn(
                'grid size-[22px] place-items-center rounded-full border-[1.5px]',
                done ? 'border-ink bg-ink text-canvas' : isNext ? 'border-2 border-ink' : 'border-line-strong',
                !done && how === null && 'group-hover/tick:border-ink',
                animate,
              )}
            >
              <Check
                size={13}
                strokeWidth={3}
                aria-hidden
                // An empty circle previews its tick on hover: you see what tapping does.
                className={done ? undefined : 'opacity-0 text-ink-3 group-hover/tick:opacity-100'}
              />
            </span>
          );
          const subtitle =
            how === 'real' ? t(`steps.${id}.doneReal`) : how === 'marked' ? t('markedByYou') : t(`steps.${id}.body`);
          const text = (
            <span className="min-w-0">
              <span className={cn('block truncate body-strong', done ? 'text-ink-2' : 'text-ink', isNext && 'max-md:font-semibold')}>
                {title}
              </span>
              <span data-testid="getting-started-subtitle" className="block small text-ink-2 md:truncate max-md:line-clamp-2">{subtitle}</span>
            </span>
          );
          return (
            <li
              key={id}
              data-testid="getting-started-step"
              data-step={id}
              data-done={done}
              data-how={how ?? 'none'}
              className="-ml-2.5 grid grid-cols-[40px_minmax(0,1fr)] border-t border-line first:border-t-0"
            >
              {how === 'real' ? (
                <span role="img" aria-label={t('done')} data-testid="getting-started-done-mark" className="grid place-items-center">
                  {circle}
                </span>
              ) : (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={how === 'marked'}
                  aria-label={t('markAs', { title })}
                  data-testid="getting-started-mark"
                  onClick={() => toggle(id, how !== 'marked')}
                  className="group/tick grid place-items-center rounded-l-control cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2"
                >
                  {circle}
                </button>
              )}
              {done ? (
                <div className="grid min-h-20 md:min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-3.5 py-3">
                  {text}
                  <span className="small text-credit">{t('done')}</span>
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="getting-started-open"
                  aria-label={`${title}. ${t(`steps.${id}.body`)}`}
                  onClick={() => startFocus(id)}
                  className="group grid min-h-20 md:min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-3.5 rounded-r-control py-3 text-left cursor-pointer hover:bg-ink/4 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2"
                >
                  {text}
                  {isNext ? (
                    <span className="inline-flex items-center gap-1 small text-ink md:h-8 md:rounded-control md:bg-ink md:px-3 md:text-canvas">
                      <span className="max-md:hidden">{t('start')}</span>
                      <ChevronRight size={14} strokeWidth={2} aria-hidden />
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 small text-ink-2 group-hover:text-ink">
                      <span className="max-md:hidden">{t('showMe')}</span>
                      <ChevronRight size={14} strokeWidth={2} aria-hidden />
                    </span>
                  )}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
