'use client';

import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { usePendingReviews } from '@/hooks/useIngestion';
import { useInboxStore } from '@/store/useInboxStore';

/**
 * "Por revisar" on phones: one short row on Inicio that opens the inbox. Tablet and desktop show
 * the full list (PendingReviewPreview); before this, phones only had the header's inbox badge.
 * Nothing to review, no row.
 */
export default function PendingReviewRow() {
  const t = useTranslations('home');
  const { data: rows = [] } = usePendingReviews();
  const openInbox = useInboxStore((s) => s.openInbox);

  if (rows.length === 0) return null;

  return (
    <button
      type="button"
      data-testid="home-review-row"
      onClick={openInbox}
      className="md:hidden my-2 w-full min-h-12 flex items-center justify-between gap-3 rounded-panel border border-line bg-surface px-4 py-3 text-left cursor-pointer transition-colors duration-150 hover:bg-surface-sunk focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      <span className="flex flex-col gap-0.5 min-w-0">
        <span className="small font-semibold text-ink">{t('reviewTitle', { count: rows.length })}</span>
        <span className="caption text-pending font-medium">{t('reviewNote')}</span>
      </span>
      <span className="inline-flex items-center gap-1 small text-ink-2 whitespace-nowrap">
        <span>{t('openInbox')}</span>
        <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
      </span>
    </button>
  );
}
