'use client';

import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useReviewCount } from '@/hooks/useReviewCount';
import { cn } from '@/lib/utils';
import { useInboxStore } from '@/store/useInboxStore';

/** How long the row takes to close once nothing is left (y2-row-collapse). */
const CLOSE_MS = 200;

/**
 * "Por revisar" on phones: one short row on Inicio that opens the inbox. Tablet and desktop show
 * the full list (PendingReviewPreview); before this, phones only had the header's inbox badge.
 * It counts bank emails and scheduled dates to confirm. Nothing to review, no row: when the last
 * one is resolved the row closes its height instead of vanishing.
 */
export default function PendingReviewRow() {
  const t = useTranslations('home');
  const count = useReviewCount();
  const openInbox = useInboxStore((s) => s.openInbox);
  const [shown, setShown] = useState({ count, closing: false });

  if (count > 0 && (shown.count !== count || shown.closing)) {
    setShown({ count, closing: false });
  } else if (count === 0 && shown.count > 0 && !shown.closing) {
    setShown({ count: shown.count, closing: true });
  }

  useEffect(() => {
    if (!shown.closing) return;
    const timer = window.setTimeout(() => setShown({ count: 0, closing: false }), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [shown.closing]);

  if (shown.count === 0) return null;

  return (
    <div
      data-motion={shown.closing ? 'collapse' : 'none'}
      aria-hidden={shown.closing || undefined}
      className={cn('md:hidden', shown.closing && 'y2-row-collapse')}
      style={shown.closing ? { animationDuration: `${CLOSE_MS}ms` } : undefined}
    >
      <div>
        <button
          type="button"
          data-testid="home-review-row"
          data-count={shown.count}
          onClick={openInbox}
          className="my-2 w-full min-h-12 flex items-center justify-between gap-3 rounded-panel border border-line bg-surface px-4 py-3 text-left cursor-pointer transition-colors duration-150 hover:bg-surface-sunk focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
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
