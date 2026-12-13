'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, Sparkles, Stamp, X } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { useMarkIdeaRead, useStampIdea, useWorkshopIdeas } from '@/hooks/useSuggestions';
import { errorTestId } from '@/i18n/use-error-text';
import { cn } from '@/lib/utils';
import {
  IDEA_DESTINATIONS,
  IDEA_KINDS,
  nextStage,
  stepIndex,
  workshopPiles,
  type Idea,
  type IdeaKind,
} from '@/features/suggestions/core/ideas';
import { IdeaCard, useStampDate } from './IdeaCard';
import { IdeaNoteForm, IdeaNotesList, RULED_PAPER } from './IdeaNotes';

const PILE_SWATCH: Record<IdeaKind, string> = {
  idea: 'var(--card-ultramar)',
  improvement: 'var(--card-menta)',
  problem: 'var(--card-coral)',
};

type Pending = { mode: 'decline' } | { mode: 'ship' } | null;

/**
 * The admin's workshop: open cards in piles by kind, one card on the bench, and its back to
 * write on. Only someone in public.app_admins sees it; the database checks every stamp again.
 */
export function WorkshopTabPanel() {
  const t = useTranslations('ideas');
  const { data: ideas = [], isLoading, isError } = useWorkshopIdeas(true);
  const piles = workshopPiles(ideas);
  const firstWithCards = IDEA_KINDS.find((kind) => piles[kind].length > 0) ?? 'idea';
  const [chosenPile, setChosenPile] = useState<IdeaKind | null>(null);
  const pile = chosenPile ?? firstWithCards;
  const [index, setIndex] = useState(0);
  const cards = piles[pile];
  const position = cards.length > 0 ? Math.min(index, cards.length - 1) : 0;
  const card = cards[position] ?? null;

  return (
    <div className="w-full px-5 md:px-6 lg:px-10 pt-6 pb-10">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-6">
        <h2 className="title-l text-ink">{t('workshop.title')}</h2>
        <p className="small text-ink-3">{t('workshop.only')}</p>
      </div>

      {isLoading ? (
        <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)_340px]">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="mx-auto h-[380px] w-full max-w-[320px] rounded-[14px]" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : isError ? (
        <p role="alert" data-testid="workshop-error" className="small text-debit">
          {t('workshop.loadError')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[220px_minmax(0,1fr)_340px] lg:gap-10">
          <aside aria-label={t('workshop.piles')} className="flex flex-col gap-4">
            <ul className="flex gap-2 overflow-x-auto y2-rail-hidden lg:flex-col">
              {IDEA_KINDS.map((kind) => {
                const selected = kind === pile;
                return (
                  <li key={kind} className="shrink-0">
                    <button
                      type="button"
                      data-testid="workshop-pile"
                      data-kind={kind}
                      data-count={piles[kind].length}
                      aria-pressed={selected}
                      onClick={() => {
                        setChosenPile(kind);
                        setIndex(0);
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-4 rounded-control border px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                        selected ? 'border-ink bg-surface shadow-card-flat' : 'border-line hover:bg-surface-sunk',
                      )}
                    >
                      <span className="flex items-center gap-2 small font-semibold text-ink">
                        <span aria-hidden="true" className="h-4 w-1.5 rounded-full" style={{ background: PILE_SWATCH[kind] }} />
                        {t(`workshop.pileNames.${kind}`)}
                      </span>
                      <span className="font-display text-[20px] font-extrabold text-ink">{piles[kind].length}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="hidden rounded-control border border-dashed border-line-strong p-3 small text-ink-3 lg:flex lg:gap-2">
              <Sparkles size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
              {t('workshop.aiHint')}
            </p>
          </aside>

          {card ? (
            <WorkshopBench
              key={card.id}
              card={card}
              pileLabel={t(`workshop.pileNames.${pile}`)}
              position={position}
              total={cards.length}
              onMove={(delta) => setIndex(stepIndex(position, delta, cards.length))}
            />
          ) : (
            <p data-testid="workshop-empty" className="self-center justify-self-center small text-ink-2">
              {t('workshop.emptyPile')}
            </p>
          )}

          {card ? (
            <aside
              aria-label={t('workshop.back')}
              data-testid="workshop-back"
              className="flex flex-col gap-5 rounded-[14px] border border-line bg-surface px-5 pt-4 pb-5"
              style={RULED_PAPER}
            >
              <h3 className="font-mono text-[11px] tracking-[0.12em] text-ink-3">{t('workshop.back').toUpperCase()}</h3>
              <IdeaNotesList suggestionId={card.id} seat="workshop" />
              <IdeaNoteForm
                key={card.id}
                suggestionId={card.id}
                testIdPrefix="workshop-note"
                seat="workshop"
                label={t('workshop.noteLabel')}
                placeholder={t('workshop.notePlaceholder')}
                internalLabel={t('workshop.internal')}
              />
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );
}

interface WorkshopBenchProps {
  card: Idea;
  pileLabel: string;
  position: number;
  total: number;
  onMove: (delta: number) => void;
}

/** The card being worked on: stamp the next stage, or decline it with a reason. */
function WorkshopBench({ card, pileLabel, position, total, onMove }: WorkshopBenchProps) {
  const t = useTranslations('ideas');
  const stamp = useStampDate();
  const [pending, setPending] = useState<Pending>(null);
  const [reason, setReason] = useState('');
  const [reasonTried, setReasonTried] = useState(false);
  const [destination, setDestination] = useState('');
  const { mutate: markRead } = useMarkIdeaRead();
  const stampIdea = useStampIdea();
  const next = nextStage(card.status);

  // Reading a card on the bench clears its unread notes for the workshop.
  const hasUnread = card.unreadCount > 0;
  useEffect(() => {
    if (hasUnread) markRead({ suggestionId: card.id, seat: 'workshop' });
  }, [card.id, hasUnread, markRead]);

  const stampNext = () => {
    if (!next || stampIdea.isPending) return;
    if (next === 'done') {
      setPending({ mode: 'ship' });
      return;
    }
    stampIdea.mutate(
      { suggestionId: card.id, status: next },
      {
        onSuccess: () =>
          toast.success(t('workshop.stamped', { title: card.title, stage: t(`stages.${next}`) })),
      },
    );
  };

  const confirmDecline = () => {
    setReasonTried(true);
    if (reason.trim().length < 3 || stampIdea.isPending) return;
    stampIdea.mutate(
      { suggestionId: card.id, status: 'declined', declineReason: reason.trim() },
      { onSuccess: () => toast.success(t('workshop.declinedToast', { title: card.title })) },
    );
  };

  const confirmShip = () => {
    if (!destination || stampIdea.isPending) return;
    stampIdea.mutate(
      { suggestionId: card.id, status: 'done', shippedPath: destination },
      {
        onSuccess: () =>
          toast.success(t('workshop.stamped', { title: card.title, stage: t('stages.done') })),
      },
    );
  };

  const reasonEmpty = reasonTried && reason.trim().length < 3;

  return (
    <section aria-label={card.title} className="flex flex-col items-center gap-4">
      <div className="flex w-full max-w-[340px] items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('workshop.prev')}
          data-testid="workshop-prev"
          disabled={total < 2}
          onClick={() => onMove(-1)}
          className="px-2"
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </Button>
        <span data-testid="workshop-position" className="small font-semibold text-ink">
          {t('workshop.position', { pile: pileLabel, index: position + 1, total })}
        </span>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t('workshop.next')}
          data-testid="workshop-next"
          disabled={total < 2}
          onClick={() => onMove(1)}
          className="px-2"
        >
          <ChevronRight size={18} aria-hidden="true" />
        </Button>
      </div>

      <div
        tabIndex={0}
        aria-describedby="workshop-keyboard-hint"
        onKeyDown={(event) => {
          if (pending) return;
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            stampNext();
          } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setPending({ mode: 'decline' });
          }
        }}
        className="w-full max-w-[320px] rounded-[14px] focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-4"
      >
        <IdeaCard
          idea={card}
          data-testid="workshop-card"
          animateStub={false}
          bandNote={
            card.authorName
              ? t('workshop.from', { name: card.authorName.toUpperCase(), date: stamp(card.createdAt) })
              : t('workshop.fromNoName', { date: stamp(card.createdAt) })
          }
        >
          {card.unreadCount > 0 ? (
            <span className="self-start rounded-chip bg-action px-2 py-0.5 label text-action-ink">
              {t('deck.unread')}
            </span>
          ) : null}
        </IdeaCard>
      </div>

      {pending?.mode === 'decline' ? (
        <div className="flex w-full max-w-[340px] flex-col gap-2 rounded-control bg-surface-sunk p-3">
          <label htmlFor={`workshop-reason-${card.id}`} className="label text-ink-2">
            {t('workshop.declineReason')}
          </label>
          <textarea
            id={`workshop-reason-${card.id}`}
            data-testid="workshop-reason"
            rows={3}
            maxLength={500}
            autoFocus
            value={reason}
            aria-invalid={reasonEmpty || undefined}
            onChange={(event) => setReason(event.target.value)}
            className={cn(
              'w-full resize-none rounded-control border bg-surface px-3 py-2 body text-ink focus:border-action focus:outline-none',
              reasonEmpty ? 'border-debit' : 'border-line-strong',
            )}
          />
          <p className={cn('small', reasonEmpty ? 'text-debit' : 'text-ink-3')} role={reasonEmpty ? 'alert' : undefined}>
            {reasonEmpty ? t('workshop.declineReasonEmpty') : t('workshop.declineReasonHint')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              data-testid="workshop-decline-confirm"
              loading={stampIdea.isPending}
              onClick={confirmDecline}
            >
              {t('workshop.declineConfirm')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPending(null)}>
              {t('workshop.cancel')}
            </Button>
          </div>
        </div>
      ) : pending?.mode === 'ship' ? (
        <div className="flex w-full max-w-[340px] flex-col gap-2 rounded-control bg-surface-sunk p-3">
          <label htmlFor={`workshop-destination-${card.id}`} className="label text-ink-2">
            {t('workshop.destination')}
          </label>
          <select
            id={`workshop-destination-${card.id}`}
            data-testid="workshop-destination"
            value={destination}
            autoFocus
            onChange={(event) => setDestination(event.target.value)}
            className="h-10 w-full rounded-control border border-line-strong bg-surface px-3 body text-ink focus:border-action focus:outline-none"
          >
            <option value="">{t('workshop.destinationPick')}</option>
            {IDEA_DESTINATIONS.map((d) => (
              <option key={d.id} value={d.path}>
                {t(`destinations.${d.id}`)}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              data-testid="workshop-ship-confirm"
              disabled={!destination}
              loading={stampIdea.isPending}
              onClick={confirmShip}
            >
              {t('workshop.destinationConfirm')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPending(null)}>
              {t('workshop.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex w-full max-w-[340px] flex-wrap items-center justify-between gap-2">
          <Button
            variant="secondary"
            size="md"
            data-testid="workshop-decline"
            leftIcon={<X size={16} aria-hidden="true" />}
            onClick={() => setPending({ mode: 'decline' })}
          >
            {t('workshop.decline')}
          </Button>
          {next ? (
            <Button
              size="md"
              data-testid="workshop-advance"
              data-next={next}
              loading={stampIdea.isPending}
              loadingLabel={t('workshop.stamping')}
              leftIcon={<Stamp size={16} aria-hidden="true" />}
              onClick={stampNext}
            >
              {t('workshop.stamp', { stage: t(`stages.${next}`) })}
            </Button>
          ) : null}
        </div>
      )}

      {stampIdea.error ? (
        <p role="alert" data-testid={errorTestId(stampIdea.error) ?? 'workshop-stamp-error'} className="small text-debit">
          {stampIdea.error.message}
        </p>
      ) : null}

      <p id="workshop-keyboard-hint" className="hidden text-center text-[11px] text-ink-3 md:block">
        {t('workshop.keyboardHint')}
      </p>
    </section>
  );
}
