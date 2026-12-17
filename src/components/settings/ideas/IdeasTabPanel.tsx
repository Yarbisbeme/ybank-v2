'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight, RotateCcw, Trophy } from 'lucide-react';
import { AchievementBadge, Button, Skeleton } from '@/components/atoms';
import {
  useIdeaNotes,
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
import { IdeaCard, IdeaSeal, useStampDate } from './IdeaCard';
import { IdeaComposer } from './IdeaComposer';
import { IdeaNoteForm, IdeaNotesList } from './IdeaNotes';

/** Long enough for the last fresh hole of a five-stage jump to finish punching. */
const PUNCH_SETTLE_MS = 1600;
const SWIPE_MIN_PX = 48;
/** Every card is at least this tall, front and back: turning or changing it never moves the page. */
const CARD_MIN_PX = 432;

/** What just happened to the card on top. Nothing moves when the screen opens. */
type CardMotion = 'none' | 'next' | 'prev' | 'flip';

const MOTION_CLASS: Record<CardMotion, string> = {
  none: '',
  next: 'motion-safe:animate-[y2-card-deal_240ms_var(--ease-standard)]',
  prev: '[--deal-from:-28px] motion-safe:animate-[y2-card-deal_240ms_var(--ease-standard)]',
  flip: 'motion-safe:animate-[y2-card-flip_320ms_var(--ease-standard)]',
};

/** "Ideas y mejoras": hand in a card, then follow it in the deck. */
export function IdeasTabPanel() {
  const t = useTranslations('ideas');
  const { data: ideas = [], isLoading, isError } = useMyIdeas();
  const [index, setIndex] = useState(0);
  const deckRef = useRef<HTMLElement>(null);

  // Clamp after a card leaves (withdrawn) without storing a second copy of the position.
  const position = ideas.length > 0 ? Math.min(index, ideas.length - 1) : 0;

  return (
    <div className="y2-ideas mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 pb-10">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:gap-[72px]">
        <div>
          <div className="flex flex-col gap-1.5 pb-6">
            <h2 className="title-l text-ink">{t('title')}</h2>
            <p className="body text-ink-2 max-w-[56ch]">{t('intro')}</p>
          </div>
          <IdeaComposer
            onHandedIn={() => {
              setIndex(0);
              requestAnimationFrame(() =>
                deckRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
              );
            }}
          />
        </div>

        {isLoading ? (
          <div className="flex flex-col items-center gap-4">
            <Skeleton className="h-[432px] w-full max-w-[320px] rounded-card" />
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
  const [motion, setMotion] = useState<CardMotion>('none');
  const [cardHeight, setCardHeight] = useState(CARD_MIN_PX);
  const holderRef = useRef<HTMLDivElement>(null);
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

  // A card that needs more room grows downwards, and the deck keeps that size from then on.
  useEffect(() => {
    const card = holderRef.current?.firstElementChild;
    if (!(card instanceof HTMLElement)) return;
    const observer = new ResizeObserver(() =>
      setCardHeight((height) => Math.max(height, card.offsetHeight)),
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [idea.id, flipped]);

  // Turning a card replaces the button that was pressed: the one in its place takes the focus.
  useEffect(() => {
    if (motion !== 'flip') return;
    holderRef.current
      ?.querySelector<HTMLElement>('[data-testid="idea-flip"]')
      ?.focus({ preventScroll: true });
  }, [motion, flipped]);

  const move = (delta: number) => {
    if (total < 2) return;
    setMotion(delta > 0 ? 'next' : 'prev');
    setFlippedId(null);
    setConfirmingId(null);
    onMove(stepIndex(position, delta, total));
  };

  const flip = () => {
    setMotion('flip');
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

      {/* The deck has its own sideways swipe: Ajustes leaves it alone instead of changing section. */}
      <div
        data-swipe-ignore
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
            className="absolute inset-x-3 top-3 bottom-0 rotate-[4deg] rounded-card border border-line-strong bg-[var(--idea-stub)]"
          />
        ) : null}
        {total > 1 ? (
          <span
            aria-hidden="true"
            className="absolute inset-x-1.5 top-1.5 bottom-0 -rotate-[3deg] rounded-card border border-line-strong bg-[var(--idea-under)]"
          />
        ) : null}

        <div
          key={`${idea.id}-${flipped ? 'back' : 'front'}`}
          ref={holderRef}
          data-testid="idea-holder"
          data-motion={motion}
          aria-live="polite"
          aria-label={t('cardLabel', { index: position + 1, total, title: idea.title })}
          role="group"
          className={cn('relative', MOTION_CLASS[motion])}
        >
          {flipped ? (
            <IdeaBack idea={idea} height={cardHeight} onFlipBack={flip} />
          ) : (
            <IdeaCard
              idea={idea}
              bandNote={t('sentOn', { date: stamp(idea.createdAt) })}
              style={{ minHeight: cardHeight }}
            >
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
            <span className="text-[12px] text-ink-3 md:hidden">{t('swipeHint')}</span>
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
    <>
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

      {confirming && canWithdraw(idea) ? (
        <div
          role="group"
          aria-label={t('withdraw')}
          className="flex flex-col gap-2 rounded-control bg-[var(--idea-stub)] p-3"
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
      ) : null}

      {/* Wraps upwards: on a narrow phone the mark goes above and "Voltear" keeps its place. */}
      <div className="flex min-h-5 flex-wrap-reverse items-center gap-x-4 gap-y-2">
        <FlipButton label={t('flip')} onClick={onFlip} />
        {idea.unreadCount > 0 ? (
          <span
            data-testid="idea-unread"
            className="inline-flex items-center rounded-chip bg-action px-2 py-0.5 label text-action-ink"
          >
            {t('unread')}
          </span>
        ) : null}
        {canWithdraw(idea) && !confirming ? (
          <button
            type="button"
            data-testid="idea-withdraw"
            onClick={onAskWithdraw}
            className="ml-auto small text-ink-3 underline-offset-2 hover:text-debit hover:underline"
          >
            {t('withdraw')}
          </button>
        ) : null}
      </div>
    </>
  );
}

function FlipButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid="idea-flip"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 small font-semibold text-ink hover:text-action focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 rounded-chip"
    >
      <RotateCcw size={14} aria-hidden="true" />
      {label}
    </button>
  );
}

interface IdeaBackProps {
  idea: Idea;
  /** The front's height: the back takes it and the notes scroll inside. */
  height: number;
  onFlipBack: () => void;
}

/** The back: the slips stuck on the card, opened at the latest, and the next one to write. */
function IdeaBack({ idea, height, onFlipBack }: IdeaBackProps) {
  const t = useTranslations('ideas');
  const notesRef = useRef<HTMLDivElement>(null);
  const { data: notes } = useIdeaNotes(idea.id, 'author');
  const noteCount = notes?.length ?? 0;

  useLayoutEffect(() => {
    const el = notesRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    // Keep the swipe inside only when there is something to scroll: otherwise the page must move.
    el.style.overscrollBehavior = el.scrollHeight > el.clientHeight ? 'contain' : 'auto';
  }, [noteCount]);

  return (
    <article
      data-testid="idea-notes"
      style={{ height }}
      className="relative flex w-full flex-col overflow-hidden rounded-card border border-[var(--idea-edge)] bg-[var(--idea-paper)] shadow-card"
    >
      <header className="flex min-h-[60px] shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-2">
        <h4 className="line-clamp-2 font-display text-[16px] font-bold leading-5 text-ink break-words">
          {idea.title}
        </h4>
        <IdeaSeal status={idea.status} data-testid="idea-back-stage" />
      </header>

      <div
        ref={notesRef}
        role="region"
        aria-label={t('notes.title')}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-3 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action"
      >
        <IdeaNotesList suggestionId={idea.id} seat="author" />
      </div>

      <div className="flex min-h-5 shrink-0 items-center px-5 pt-2 pb-5 box-content">
        <FlipButton label={t('deck.flipBack')} onClick={onFlipBack} />
      </div>

      <div className="flex min-h-[92px] shrink-0 flex-col justify-center border-t border-line bg-[var(--idea-stub)] px-3 py-3">
        <IdeaNoteForm
          suggestionId={idea.id}
          seat="author"
          testIdPrefix="idea-reply"
          label={t('notes.replyLabel')}
          placeholder={t('notes.replyPlaceholder')}
        />
      </div>
    </article>
  );
}
