'use client';

import { useTranslations } from 'next-intl';
import { usePendingReviews } from '@/hooks/useIngestion';
import { partitionReviewRows } from '@/lib/review-queue';
import { useInboxStore } from '@/store/useInboxStore';

/**
 * Calm editorial cue under "Movimientos" when bank emails await confirmation.
 * Opens the global Buzón sheet instead of pushing the transaction ledger down.
 */
export default function ReviewQueue() {
  const { data: rows = [] } = usePendingReviews();
  const openInbox = useInboxStore((s) => s.openInbox);
  const t = useTranslations('movements.review');

  if (rows.length === 0) return null;

  const { drafts } = partitionReviewRows(rows);
  const message =
    drafts.length > 0 ? t('drafts', { count: drafts.length }) : t('notices', { count: rows.length });

  return (
    <div
      role="region"
      aria-label={t('region')}
      className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 small text-ink-2"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={openInbox}
        className="small font-medium text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
      >
        {t('open')}
      </button>
    </div>
  );
}
