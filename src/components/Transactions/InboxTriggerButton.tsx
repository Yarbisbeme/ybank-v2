'use client';

import { useTranslations } from 'next-intl';
import { Inbox } from 'lucide-react';
import { IconButton } from '@/components/atoms';
import { useReviewCount } from '@/hooks/useReviewCount';
import { useInboxStore } from '@/store/useInboxStore';

/**
 * Global Buzón icon button showing a numeric pending badge when bank emails or scheduled dates
 * await review. On Inicio it is the only way in on phones (owner 2026-12-20): the row under the
 * cards said the same thing twice.
 */
export function InboxTriggerButton() {
  const t = useTranslations();
  const count = useReviewCount();
  const openInbox = useInboxStore((s) => s.openInbox);

  return (
    <div className="relative inline-flex shrink-0">
      <IconButton
        variant="surface"
        size="md"
        // The badge is aria-hidden: the count is spoken through the label instead.
        aria-label={t('header.inbox', { count })}
        data-testid="inbox-trigger"
        data-count={count}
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
