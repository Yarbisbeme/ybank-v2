'use client';

import { useEffect } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AchievementBadge } from '@/components/atoms';
import { START_APP_TOUR_EVENT, startFocus } from '@/components/organisms/app-tour';
import { useGettingStarted } from '@/hooks/useGettingStarted';
import { cn } from '@/lib/utils';

/**
 * Inicio, "Primeros pasos" (owner approved 2026-12-08): five steps that make YBank fill itself.
 * Each one ticks off from the person's data, never from a click here; a step is a door to the
 * exact control ("Muéstrame"). Plain lines on the canvas, no box. Only a step done since the last
 * visit animates; nothing moves on load. Gone when all are done (after one "Listo") or hidden.
 */
export function GettingStarted() {
  const t = useTranslations('gettingStarted');
  const { view, setHidden } = useGettingStarted();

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
            data-testid="getting-started-count"
            className={cn(
              'label text-ink tabular-nums rounded-chip',
              view.justDone.length > 0 && 'motion-safe:animate-[y2-count-flash_900ms_var(--ease-standard)]',
            )}
          >
            {t('progress', { done: view.doneCount, total: view.total })}
          </span>
          <span className="grid flex-1 max-w-36 grid-cols-5 gap-1" aria-hidden>
            {view.steps.map((s, i) => (
              <i key={s.id} className={cn('block h-[3px] rounded-chip', i < view.doneCount ? 'bg-ink' : 'bg-line-strong')} />
            ))}
          </span>
        </div>
        <button
          type="button"
          onClick={hide}
          className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink cursor-pointer rounded-chip order-2 md:order-none md:mt-1.5 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          {t('hide')}
        </button>
      </div>

      <ol className="flex flex-col">
        {view.steps.map(({ id, done }) => {
          const isNext = id === view.next;
          const just = view.justDone.includes(id);
          return (
            <li key={id} className="border-t border-line first:border-t-0">
              <button
                type="button"
                data-testid="getting-started-step"
                data-step={id}
                data-done={done}
                aria-disabled={done || undefined}
                aria-label={`${t(`steps.${id}.title`)}. ${done ? t('done') : t(`steps.${id}.body`)}`}
                onClick={done ? undefined : () => startFocus(id)}
                className={cn(
                  'group -ml-2.5 grid w-[calc(100%+0.625rem)] min-h-20 md:min-h-16 grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-control py-3 pl-2.5 text-left',
                  done ? 'cursor-default' : 'cursor-pointer hover:bg-ink/4',
                  'focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                )}
              >
                <span
                  className={cn(
                    'grid size-[22px] place-items-center rounded-full border-[1.5px]',
                    done ? 'border-ink bg-ink text-canvas' : isNext ? 'border-2 border-ink max-md:border-ink' : 'border-line-strong',
                    just && 'motion-safe:animate-[y2-step-pop_300ms_var(--ease-standard)]',
                  )}
                >
                  {done ? <Check size={13} strokeWidth={3} aria-hidden /> : null}
                </span>
                <span className="min-w-0">
                  <span className={cn('block truncate body-strong', done ? 'text-ink-2' : 'text-ink', isNext && 'max-md:font-semibold')}>
                    {t(`steps.${id}.title`)}
                  </span>
                  <span className="block small text-ink-2 md:truncate max-md:line-clamp-2">{t(`steps.${id}.body`)}</span>
                </span>
                {done ? (
                  <span className="small text-credit">{t('done')}</span>
                ) : isNext ? (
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
            </li>
          );
        })}
      </ol>
    </section>
  );
}
