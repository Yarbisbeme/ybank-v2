'use client';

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

  if (rows.length === 0) return null;

  const { drafts } = partitionReviewRows(rows);
  const message =
    drafts.length > 0
      ? drafts.length === 1
        ? '1 recibo del banco esperando tu visto bueno'
        : `${drafts.length} recibos del banco esperando tu visto bueno`
      : rows.length === 1
        ? 'Tienes 1 aviso en tu buzón'
        : `Tienes ${rows.length} avisos en tu buzón`;

  return (
    <div
      role="region"
      aria-label="Por revisar"
      className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 small text-ink-2"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={openInbox}
        className="small font-semibold text-action hover:underline cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
      >
        Abrir buzón →
      </button>
    </div>
  );
}
