'use client';

import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useReviewCountState } from '@/hooks/useReviewCount';
import { cn } from '@/lib/utils';
import { useInboxStore } from '@/store/useInboxStore';

/** How long the row takes to close once nothing is left (y2-row-collapse). */
const CLOSE_MS = 200;

type RowMotion = 'none' | 'expand' | 'collapse';

/**
 * "Por revisar" on phones: one short line on Inicio that opens the inbox. Tablet and desktop show
 * the full list (PendingReviewPreview); before this, phones only had the header's inbox badge.
 * It counts bank emails and scheduled dates to confirm. Nothing to review, no line.
 *
 * It moves only for news: when emails arrive while Inicio is open it opens its space, and when
 * the last one is resolved it closes it. When the count is simply learned (the page opening, the
 * device's copy loading) it is just there, with no movement.
 */
export default function PendingReviewRow() {
  const t = useTranslations('home');
  const { count, known } = useReviewCountState();
  const openInbox = useInboxStore((s) => s.openInbox);
  const [shown, setShown] = useState<{ count: number; known: boolean; motion: RowMotion }>({
    count: known ? count : 0,
    known,
    motion: 'none',
  });

  if (known && !shown.known) {
    // First answer: no news, the line is just there or not.
    setShown({ count, known: true, motion: 'none' });
  } else if (known && count > 0 && (shown.count !== count || shown.motion === 'collapse')) {
    // From nothing to something is news and opens its space; a new number on an open line is not.
    setShown({ count, known: true, motion: shown.count === 0 || shown.motion === 'collapse' ? 'expand' : shown.motion });
  } else if (known && count === 0 && shown.count > 0 && shown.motion !== 'collapse') {
    setShown({ count: shown.count, known: true, motion: 'collapse' });
  }

  useEffect(() => {
    if (shown.motion !== 'collapse') return;
    const timer = window.setTimeout(() => setShown({ count: 0, known: true, motion: 'none' }), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [shown.motion]);

  if (shown.count === 0) return null;

  const closing = shown.motion === 'collapse';

  return (
    <div
      data-motion={shown.motion}
      aria-hidden={closing || undefined}
      className={cn('md:hidden', closing && 'y2-row-collapse', shown.motion === 'expand' && 'y2-row-expand')}
      style={closing ? { animationDuration: `${CLOSE_MS}ms` } : undefined}
    >
      <div>
        {/* A flat line between the cards and the month, not a box: it is a way in, not a block. */}
        <button
          type="button"
          data-testid="home-review-row"
          data-count={shown.count}
          onClick={openInbox}
          className="w-full min-h-12 flex items-center justify-between gap-3 border-b border-line py-2.5 text-left cursor-pointer transition-colors duration-150 hover:bg-surface-sunk focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          <span className="flex flex-col gap-0.5 min-w-0">
            <span className="small font-semibold text-ink">{t('reviewTitle', { count: shown.count })}</span>
            <span className="caption text-pending font-medium">{t('reviewNote')}</span>
          </span>
          <span className="inline-flex items-center gap-1 small text-ink-2 whitespace-nowrap">
            <span>{t('openInbox')}</span>
            <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
          </span>
        </button>
      </div>
    </div>
  );
}
