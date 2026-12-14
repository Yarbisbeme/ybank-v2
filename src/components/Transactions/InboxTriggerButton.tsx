'use client';

import { useTranslations } from 'next-intl';
import { Inbox } from 'lucide-react';
import { IconButton } from '@/components/atoms';
import { usePendingReviews } from '@/hooks/useIngestion';
import { useInboxStore } from '@/store/useInboxStore';

/** Global Buzón icon button showing a numeric pending badge when bank emails await review. */
export function InboxTriggerButton() {
  const t = useTranslations();
  const { data: rows = [] } = usePendingReviews();
  const openInbox = useInboxStore((s) => s.openInbox);
  const count = rows.length;

  return (
    <div className="relative inline-flex shrink-0">
      <IconButton
        variant="surface"
        size="md"
        // The badge is aria-hidden: the count is spoken through the label instead.
        aria-label={t('header.inbox', { count })}
        data-testid="inbox-trigger"
        onClick={openInbox}
      >
        <Inbox size={18} strokeWidth={2} />
      </IconButton>

      {count > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-1.5 -right-1.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-chip bg-pending px-1 nav font-semibold text-pending-ink tabular-nums"
        >
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </div>
  );
}
