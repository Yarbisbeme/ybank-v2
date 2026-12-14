'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Scissors } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  stubHoles,
  type Idea,
  type IdeaKind,
  type IdeaStatus,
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

/** One ink per stage, shared by the seal and the current hole (tokens.css, .y2-ideas). */
export const stageInk = (status: IdeaStatus) => `var(--stage-${status})`;

/** "4 dic": the date on cards and notes, in Santo Domingo's calendar. */
export function useShortDate() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Santo_Domingo',
  });
  return (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return format.format(date).replace(/\./g, '');
  };
}

/** "4 DIC": the same date, stamped on the card's band. */
export function useStampDate() {
  const short = useShortDate();
  return (iso: string) => short(iso).toUpperCase();
}

/** The rubber stamp with the card's stage. */
export function IdeaSeal({ status, className, ...props }: { status: IdeaStatus } & React.ComponentProps<'span'>) {
  const t = useTranslations('ideas.stages');
  return (
    <span
      {...props}
      style={{ color: stageInk(status) }}
      className={cn(
        'shrink-0 rotate-[-4deg] rounded-control border-2 border-current px-1.5 font-mono text-[12px] font-semibold tracking-[0.16em]',
        className,
      )}
    >
      {t(status).toUpperCase()}
    </span>
  );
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
    <div
      data-testid="idea-stub"
      className="relative min-h-[92px] border-t-2 border-dashed border-line-strong bg-[var(--idea-stub)] px-3 pt-3.5 pb-3"
    >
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
        <>
          <ol aria-label={t('stubHint')} className="flex items-center justify-between px-2.5">
            {stubHoles(idea.status, animate ? idea.seenStatus : null).map((hole, i, holes) => {
              const freshOrder = holes.slice(0, i).filter((h) => h.fresh).length;
              const now = hole.state === 'current' || (done && i === holes.length - 1);
              return (
                <li
                  key={hole.stage}
                  data-testid="idea-stage"
                  data-stage={hole.stage}
                  data-state={hole.state}
                  data-fresh={hole.fresh ? 'true' : 'false'}
                  aria-current={now ? 'step' : undefined}
                  className="relative"
                >
                  <span
                    aria-hidden="true"
                    style={{
                      animationDelay: hole.fresh ? `${freshOrder * 140}ms` : undefined,
                      ...(now && {
                        background: stageInk(idea.status),
                        boxShadow: `0 0 0 2px var(--idea-stub), 0 0 0 4px ${stageInk(idea.status)}`,
                      }),
                    }}
                    className={cn(
                      'block size-4 rounded-full',
                      hole.state === 'open' ? 'border-2 border-dashed border-line-strong' : 'bg-ink',
                      hole.fresh &&
                        'motion-safe:animate-[y2-hole-punch_420ms_var(--ease-standard)_both]',
                    )}
                  />
                  <span className="sr-only">{t(`stages.${hole.stage}`)}</span>
                </li>
              );
            })}
          </ol>
          {/* Only the current stage is written: five names at 12 px do not fit a phone on one line. */}
          <p
            aria-hidden="true"
            data-testid="idea-stage-name"
            style={{ color: stageInk(idea.status) }}
            className="mt-[18px] px-2 text-right label whitespace-nowrap"
          >
            {t(`stages.${idea.status}`)}
          </p>
        </>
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
  style?: React.CSSProperties;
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
  style,
  'data-testid': testId = 'idea-card',
}: IdeaCardProps) {
  const t = useTranslations('ideas');
  const declined = idea.status === 'declined';

  return (
    <article
      data-testid={testId}
      data-kind={idea.kind}
      data-status={idea.status}
      style={style}
      className={cn(
        'relative flex w-full flex-col overflow-hidden rounded-card border border-[var(--idea-edge)] bg-[var(--idea-paper)] shadow-card',
        className,
      )}
    >
      <header
        style={KIND_BAND[idea.kind]}
        className={cn(
          'flex h-[54px] shrink-0 items-center justify-between gap-3 px-4 font-mono text-[12px] font-medium tracking-[0.12em]',
          declined && 'saturate-[0.35]',
        )}
      >
        {/* The band's colour tells the kind; whoever cannot see it hears it. */}
        <span>
          {t('band')}
          <span className="sr-only">: {t(`kinds.${idea.kind}`)}</span>
        </span>
        {bandNote ? <span className="truncate opacity-80">{bandNote}</span> : null}
      </header>

      <div className="flex flex-1 flex-col gap-3 px-5 pt-4 pb-5">
        <h3 className="font-display text-[20px] font-extrabold leading-[1.15] text-ink break-words">
          {idea.title}
        </h3>
        {idea.body ? (
          <p className="body text-ink-2 whitespace-pre-line break-words line-clamp-6">{idea.body}</p>
        ) : null}
        {/* At the bottom, so what can be pressed stays in the same place on every card. */}
        <div className="mt-auto flex flex-col gap-3 pt-1">
          {declined ? (
            <IdeaSeal status="declined" aria-hidden="true" className="mb-1.5 self-end rotate-[-8deg]" />
          ) : null}
          {children}
        </div>
      </div>

      <IdeaStub idea={idea} animate={animateStub} />
    </article>
  );
}
