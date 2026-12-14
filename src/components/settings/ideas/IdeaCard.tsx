'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Scissors } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  stubHoles,
  type Idea,
  type IdeaKind,
} from '@/features/suggestions/core/ideas';

/**
 * Each kind of card has its own band, from the card palette. The text on it is chosen for
 * contrast: white reads on ultramar, ink reads on menta and coral.
 */
const KIND_BAND: Record<IdeaKind, { background: string; color: string }> = {
  idea: { background: 'var(--card-ultramar)', color: '#ffffff' },
  improvement: { background: 'var(--card-menta)', color: '#0e0e10' },
  problem: { background: 'var(--card-coral)', color: '#0e0e10' },
};

/** "4 DIC": the date stamped on cards and notes, in Santo Domingo's calendar. */
export function useStampDate() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Santo_Domingo',
  });
  return (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return format.format(date).replace(/\./g, '').toUpperCase();
  };
}

export interface IdeaStubProps {
  idea: Pick<Idea, 'status' | 'seenStatus'>;
  /** The workshop never animates: only the author's deck punches new stages. */
  animate?: boolean;
}

/** The ticket's stub: five holes, punched up to the card's stage. A declined card's stub is cut. */
export function IdeaStub({ idea, animate = true }: IdeaStubProps) {
  const t = useTranslations('ideas');
  const done = idea.status === 'done';

  return (
    <div className="relative border-t-2 border-dashed border-line-strong bg-surface-sunk px-3 pt-3.5 pb-3">
      {/* The two half-circle notches where the stub tears off. */}
      <span aria-hidden="true" className="absolute -left-2.5 -top-2.5 size-5 rounded-full bg-canvas" />
      <span aria-hidden="true" className="absolute -right-2.5 -top-2.5 size-5 rounded-full bg-canvas" />

      {idea.status === 'declined' ? (
        <p
          data-testid="idea-stub-cut"
          className="flex items-center justify-center gap-2 py-2 small text-ink-3"
        >
          <Scissors size={14} aria-hidden="true" />
          {t('deck.cutStub')}
        </p>
      ) : (
        // Columns as wide as their names: at 12 px five equal ones make the long names collide.
        <ol
          aria-label={t('stubHint')}
          className="grid grid-cols-[repeat(5,minmax(min-content,auto))] justify-between gap-x-1.5"
        >
          {stubHoles(idea.status, animate ? idea.seenStatus : null).map((hole, i, holes) => {
            const freshOrder = holes.slice(0, i).filter((h) => h.fresh).length;
            return (
              <li
                key={hole.stage}
                data-testid="idea-stage"
                data-stage={hole.stage}
                data-state={hole.state}
                data-fresh={hole.fresh ? 'true' : 'false'}
                aria-current={hole.state === 'current' ? 'step' : undefined}
                className="flex flex-col items-center gap-1.5 text-center"
              >
                <span
                  aria-hidden="true"
                  style={hole.fresh ? { animationDelay: `${freshOrder * 140}ms` } : undefined}
                  className={cn(
                    'block size-4 rounded-full',
                    hole.state === 'open'
                      ? 'border-2 border-dashed border-line-strong'
                      : done
                        ? 'bg-lime'
                        : 'bg-ink',
                    hole.state === 'current' && 'ring-2 ring-action ring-offset-2 ring-offset-surface-sunk',
                    hole.fresh &&
                      'motion-safe:animate-[y2-hole-punch_420ms_var(--ease-standard)_both]',
                  )}
                />
                <span
                  className={cn(
                    'text-[12px] leading-tight',
                    hole.state === 'current' || (done && i === holes.length - 1)
                      ? 'font-semibold text-ink'
                      : hole.state === 'punched'
                        ? 'text-ink-2'
                        : 'text-ink-3',
                  )}
                >
                  {t(`stages.${hole.stage}`)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export interface IdeaCardProps {
  idea: Idea;
  /** Top line of the band's right side: when it was sent, or who sent it in the workshop. */
  bandNote?: React.ReactNode;
  animateStub?: boolean;
  /** Under the body: the achievement, the reason, a note mark. */
  children?: React.ReactNode;
  className?: string;
  'data-testid'?: string;
}

/**
 * The front of an idea card: a vertical ticket with the kind's coloured band, the idea in the
 * person's own words, and the stub that records how far it went.
 */
export function IdeaCard({
  idea,
  bandNote,
  animateStub = true,
  children,
  className,
  'data-testid': testId = 'idea-card',
}: IdeaCardProps) {
  const t = useTranslations('ideas');
  const declined = idea.status === 'declined';
  const done = idea.status === 'done';
  const band = done
    ? { background: 'var(--lime)', color: 'var(--lime-ink)' }
    : KIND_BAND[idea.kind];

  return (
    <article
      data-testid={testId}
      data-kind={idea.kind}
      data-status={idea.status}
      className={cn(
        'relative w-full overflow-hidden rounded-card bg-surface shadow-card',
        declined && 'saturate-[0.35]',
        className,
      )}
    >
      <header
        style={band}
        className="flex h-[54px] items-center justify-between gap-3 px-4 font-mono text-[12px] font-medium tracking-[0.12em]"
      >
        <span>{t(`kindBand.${idea.kind}`)}</span>
        {bandNote ? <span className="truncate opacity-80">{bandNote}</span> : null}
      </header>

      <div className={cn('flex flex-col gap-3 px-5 pt-4 pb-5', declined && 'opacity-70')}>
        <h3 className="font-display text-[20px] font-extrabold leading-[1.15] text-ink break-words">
          {idea.title}
        </h3>
        {idea.body ? (
          <p className="body text-ink-2 whitespace-pre-line break-words line-clamp-6">{idea.body}</p>
        ) : null}
        {children}
      </div>

      {declined ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-4 top-[68px] rotate-[-8deg] rounded-control border-2 border-debit px-2 py-0.5 font-mono text-[12px] font-semibold tracking-[0.2em] text-debit"
        >
          {t('deck.declined').toUpperCase()}
        </span>
      ) : null}

      <IdeaStub idea={idea} animate={animateStub} />
    </article>
  );
}
