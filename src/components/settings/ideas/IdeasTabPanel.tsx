'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight, RotateCcw, Trophy } from 'lucide-react';
import { AchievementBadge, Button, Skeleton } from '@/components/atoms';
import {
  useMarkIdeaRead,
  useMarkIdeasSeen,
  useMyIdeas,
  useWithdrawIdea,
} from '@/hooks/useSuggestions';
import { errorTestId } from '@/i18n/use-error-text';
import { cn } from '@/lib/utils';
import {
  canWithdraw,
  stepIndex,
  stubHoles,
  unreadTotal,
  type Idea,
} from '@/features/suggestions/core/ideas';
import { IdeaCard, useStampDate } from './IdeaCard';
import { IdeaComposer } from './IdeaComposer';
import { IdeaNoteForm, IdeaNotesList, RULED_PAPER } from './IdeaNotes';

/** Long enough for the last fresh hole of a five-stage jump to finish punching. */
const PUNCH_SETTLE_MS = 1600;
const SWIPE_MIN_PX = 48;

/** "Ideas y mejoras": hand in a card, then follow it in the deck. */
export function IdeasTabPanel() {
  const t = useTranslations('ideas');
  const { data: ideas = [], isLoading, isError } = useMyIdeas();
  const [index, setIndex] = useState(0);
  const deckRef = useRef<HTMLElement>(null);

  // Clamp after a card leaves (withdrawn) without storing a second copy of the position.
  const position = ideas.length > 0 ? Math.min(index, ideas.length - 1) : 0;

  return (
    <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 pb-10">
      <div className="flex flex-col gap-1.5 pb-6">
        <h2 className="title-l text-ink">{t('title')}</h2>
        <p className="body text-ink-2 max-w-[56ch]">{t('intro')}</p>
      </div>

      <div className="grid grid-cols-1 gap-10 md:grid-cols-[minmax(0,420px)_minmax(0,1fr)] md:items-start lg:gap-16">
        <IdeaComposer
          onHandedIn={() => {
            setIndex(0);
            requestAnimationFrame(() =>
              deckRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
            );
          }}
        />

        {isLoading ? (
          <div className="flex flex-col items-center gap-4">
            <Skeleton className="h-[360px] w-full max-w-[320px] rounded-[14px]" />
          </div>
        ) : isError ? (
          <p role="alert" data-testid="idea-deck-error" className="small text-debit">
            {t('deck.loadError')}
          </p>
        ) : ideas.length > 0 ? (
          <IdeaDeck ref={deckRef} ideas={ideas} position={position} onMove={setIndex} />
        ) : null}
      </div>
    </div>
  );
}

interface IdeaDeckProps {
  ideas: Idea[];
  position: number;
  onMove: (index: number) => void;
  ref: React.Ref<HTMLElement>;
}

function IdeaDeck({ ideas, position, onMove, ref }: IdeaDeckProps) {
  const t = useTranslations('ideas.deck');
  const stamp = useStampDate();
  const [flippedId, setFlippedId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const { mutate: markRead } = useMarkIdeaRead();
  const { mutate: markSeen } = useMarkIdeasSeen();
  const withdraw = useWithdrawIdea();

  const total = ideas.length;
  const idea = ideas[position];
  const flipped = flippedId === idea.id;
  const unread = unreadTotal(ideas);

  // New stages punch once: after the animation has played, tell the database they were seen.
  const hasFresh = ideas.some((i) => stubHoles(i.status, i.seenStatus).some((h) => h.fresh));
  useEffect(() => {
    if (!hasFresh) return;
    const timer = setTimeout(() => markSeen(), PUNCH_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [hasFresh, markSeen]);

  const move = (delta: number) => {
    if (total < 2) return;
    setFlippedId(null);
    setConfirmingId(null);
    onMove(stepIndex(position, delta, total));
  };

  const flip = () => {
    if (flipped) {
      setFlippedId(null);
      return;
    }
    setFlippedId(idea.id);
    setConfirmingId(null);
    if (idea.unreadCount > 0) markRead({ suggestionId: idea.id, seat: 'author' });
  };

  return (
    <section
      ref={ref}
      aria-labelledby="idea-deck-title"
      data-testid="idea-deck"
      className="flex flex-col items-center gap-5 scroll-mt-24"
    >
      <div className="flex w-full max-w-[340px] items-baseline justify-between gap-3">
        <h3 id="idea-deck-title" className="title text-ink">
          {t('title')}
        </h3>
        <span className="small text-ink-2" data-testid="idea-deck-summary">
          {unread > 0 ? t('summaryUnread', { count: total, unread }) : t('summary', { count: total })}
        </span>
      </div>

      <div
        className="relative w-full max-w-[320px] touch-pan-y"
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse') return;
          swipeStart.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={(event) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (!start) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > Math.abs(dy) * 1.5) {
            move(dx < 0 ? 1 : -1);
          }
        }}
        onPointerCancel={() => {
          swipeStart.current = null;
        }}
      >
        {/* The cards waiting behind: they show how big the deck is, nothing more. */}
        {total > 2 ? (
          <span
            aria-hidden="true"
            className="absolute inset-x-3 top-3 bottom-0 rotate-[4deg] rounded-[14px] border border-line bg-surface-sunk"
          />
        ) : null}
        {total > 1 ? (
          <span
            aria-hidden="true"
            className="absolute inset-x-1.5 top-1.5 bottom-0 -rotate-[3deg] rounded-[14px] border border-line bg-surface"
          />
        ) : null}

        <div
          key={`${idea.id}-${flipped ? 'back' : 'front'}`}
          aria-live="polite"
          aria-label={t('cardLabel', { index: position + 1, total, title: idea.title })}
          role="group"
          className="relative motion-safe:animate-[y2-card-flip_320ms_var(--ease-standard)]"
        >
          {flipped ? (
            <IdeaBack idea={idea} onFlipBack={flip} />
          ) : (
            <IdeaCard idea={idea} bandNote={t('sentOn', { date: stamp(idea.createdAt) })}>
              <IdeaFrontExtras
                idea={idea}
                onFlip={flip}
                confirming={confirmingId === idea.id}
                onAskWithdraw={() => setConfirmingId(idea.id)}
                onKeep={() => setConfirmingId(null)}
                withdrawing={withdraw.isPending}
                withdrawError={withdraw.error}
                onWithdraw={() =>
                  withdraw.mutate(idea.id, {
                    onSuccess: () => setConfirmingId(null),
                  })
                }
              />
            </IdeaCard>
          )}
        </div>
      </div>

      {total > 1 ? (
        <div className="flex w-full max-w-[320px] items-center justify-between gap-3">
          <Button
            variant="secondary"
            size="sm"
            data-testid="idea-prev"
            aria-label={t('prev')}
            onClick={() => move(-1)}
            className="px-2"
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </Button>
          <p className="flex flex-col items-center text-center">
            <span data-testid="idea-position" className="small font-semibold text-ink">
              {t('position', { index: position + 1, total })}
            </span>
            <span className="text-[11px] text-ink-3 md:hidden">{t('swipeHint')}</span>
          </p>
          <Button
            variant="secondary"
            size="sm"
            data-testid="idea-next"
            aria-label={t('next')}
            onClick={() => move(1)}
            className="px-2"
          >
            <ChevronRight size={18} aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </section>
  );
}

interface IdeaFrontExtrasProps {
  idea: Idea;
  onFlip: () => void;
  confirming: boolean;
  onAskWithdraw: () => void;
  onKeep: () => void;
  onWithdraw: () => void;
  withdrawing: boolean;
  withdrawError: Error | null;
}

/** What sits under the idea on the front: the achievement, the reason, the note mark, actions. */
function IdeaFrontExtras({
  idea,
  onFlip,
  confirming,
  onAskWithdraw,
  onKeep,
  onWithdraw,
  withdrawing,
  withdrawError,
}: IdeaFrontExtrasProps) {
  const t = useTranslations('ideas.deck');

  return (
    <div className="flex flex-col gap-3 pt-1">
      {idea.status === 'done' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <AchievementBadge
            data-testid="idea-achievement"
            icon={<Trophy size={12} aria-hidden="true" />}
            label={t('achievement')}
          />
          {idea.shippedPath ? (
            <Link
              href={idea.shippedPath}
              data-testid="idea-show-me"
              className="inline-flex items-center gap-1 small font-semibold text-action hover:underline"
            >
              {t('showMe')}
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      ) : null}

      {idea.status === 'declined' && idea.declineReason ? (
        <p data-testid="idea-decline-reason" className="small text-ink border-l-2 border-debit pl-3">
          {t('declinedReason', { reason: idea.declineReason })}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          data-testid="idea-flip"
          onClick={onFlip}
          className="inline-flex items-center gap-1.5 small font-semibold text-ink hover:text-action focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 rounded-chip"
        >
          <RotateCcw size={14} aria-hidden="true" />
          {t('flip')}
        </button>
        {idea.unreadCount > 0 ? (
          <span
            data-testid="idea-unread"
            className="inline-flex items-center gap-1.5 rounded-chip bg-action px-2 py-0.5 label text-action-ink"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-action-ink" />
            {t('unread')}
          </span>
        ) : null}
      </div>

      {canWithdraw(idea) ? (
        confirming ? (
          <div
            role="group"
            aria-label={t('withdraw')}
            className="flex flex-col gap-2 rounded-control bg-surface-sunk p-3"
          >
            <p className="small text-ink">{t('withdrawAsk')}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                size="sm"
                data-testid="idea-withdraw-confirm"
                loading={withdrawing}
                onClick={onWithdraw}
              >
                {t('withdrawConfirm')}
              </Button>
              <Button variant="ghost" size="sm" onClick={onKeep}>
                {t('withdrawKeep')}
              </Button>
            </div>
            {withdrawError ? (
              <p role="alert" data-testid={errorTestId(withdrawError) ?? 'idea-withdraw-error'} className="small text-debit">
                {withdrawError.message}
              </p>
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            data-testid="idea-withdraw"
            onClick={onAskWithdraw}
            className="self-start small text-ink-3 underline-offset-2 hover:text-debit hover:underline"
          >
            {t('withdraw')}
          </button>
        )
      ) : null}
    </div>
  );
}

/** The back: notes on ruled paper and the next line to write. */
function IdeaBack({ idea, onFlipBack }: { idea: Idea; onFlipBack: () => void }) {
  const t = useTranslations('ideas');
  const stamp = useStampDate();

  return (
    <article
      data-testid="idea-notes"
      className={cn('relative w-full overflow-hidden rounded-[14px] bg-surface shadow-card')}
    >
      <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
        <span className="font-mono text-[11px] tracking-[0.12em] text-ink-3">
          {t('notes.yours', { date: stamp(idea.createdAt) })}
        </span>
        <span
          data-testid="idea-back-stage"
          className="rotate-[-4deg] rounded-[6px] border-2 border-ink px-1.5 font-mono text-[10px] font-semibold tracking-[0.16em] text-ink"
        >
          {t(`stages.${idea.status}`).toUpperCase()}
        </span>
      </header>

      <div className="flex flex-col gap-5 px-5 pt-4 pb-5" style={RULED_PAPER}>
        <p className="font-display text-[16px] font-bold text-ink break-words">{idea.title}</p>
        <IdeaNotesList suggestionId={idea.id} seat="author" />
        <IdeaNoteForm
          suggestionId={idea.id}
          seat="author"
          testIdPrefix="idea-reply"
          label={t('notes.replyLabel')}
          placeholder={t('notes.replyPlaceholder')}
        />
        <button
          type="button"
          data-testid="idea-flip"
          onClick={onFlipBack}
          className="inline-flex items-center gap-1.5 self-start small font-semibold text-ink hover:text-action focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 rounded-chip"
        >
          <RotateCcw size={14} aria-hidden="true" />
          {t('deck.flipBack')}
        </button>
      </div>
    </article>
  );
}
