'use client';

import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { IconButton } from '@/components/atoms';

/** «1 de 3» in the Buzón's own header: these cards are the person's, with nothing written over them. */
export function InboxStepper({ index, total, onStep }: { index: number; total: number; onStep: (delta: number) => void }) {
  const t = useTranslations('inbox.receipt');
  if (total < 2) return null;
  return (
    <div className="flex items-center gap-0.5 small tabular-nums text-ink-2">
      <IconButton variant="ghost" size="sm" data-testid="inbox-previous" aria-label={t('previous')} disabled={index === 0} onClick={() => onStep(-1)}>
        <ChevronLeft size={16} strokeWidth={2} />
      </IconButton>
      <span data-testid="inbox-position">{t('position', { current: index + 1, total })}</span>
      <IconButton variant="ghost" size="sm" data-testid="inbox-next" aria-label={t('next')} disabled={index === total - 1} onClick={() => onStep(1)}>
        <ChevronRight size={16} strokeWidth={2} />
      </IconButton>
    </div>
  );
}
