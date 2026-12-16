'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { ViewEmailButton } from './InboundEmailView';

const stepButton =
  'inline-flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';

export interface TransferReceiptFrameProps {
  emailId: string;
  ariaLabel: string;
  badgeLabel: string;
  date: string;
  index: number;
  total: number;
  onStep: (delta: number) => void;
  children: React.ReactNode;
}

/** Tactile stacked receipt shell shared by explicit-choice transfer confirmation cards (no swipe). */
export function TransferReceiptFrame({
  emailId,
  ariaLabel,
  badgeLabel,
  date,
  index,
  total,
  onStep,
  children,
}: TransferReceiptFrameProps) {
  const t = useTranslations('inbox');
  const locale = useLocale() as Locale;

  return (
    <div className="relative pb-2">
      {total > 1 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2.5 bottom-0 h-5 rounded-panel border border-line bg-surface opacity-75 scale-[0.97] origin-bottom"
        />
      ) : null}

      <article
        data-review-id={emailId}
        aria-label={ariaLabel}
        className="relative flex flex-col gap-3.5 rounded-panel border border-line-strong bg-surface p-4 sm:p-5 shadow-card"
      >
        <div className="flex items-center justify-between gap-2 label text-ink-2">
          <span className="inline-flex items-baseline gap-2">
            {shortDate(date, locale)}
            <ViewEmailButton emailId={emailId} />
          </span>
          {total > 1 ? (
            <div className="inline-flex items-center gap-1 tabular-nums">
              <button
                type="button"
                disabled={index === 0}
                onClick={() => onStep(-1)}
                data-testid="inbox-previous" aria-label={t('receipt.previous')}
                className={stepButton}
              >
                <ChevronLeft size={16} strokeWidth={2} />
              </button>
              <span>{t('receipt.position', { current: index + 1, total })}</span>
              <button
                type="button"
                disabled={index === total - 1}
                onClick={() => onStep(1)}
                data-testid="inbox-next" aria-label={t('receipt.next')}
                className={stepButton}
              >
                <ChevronRight size={16} strokeWidth={2} />
              </button>
            </div>
          ) : (
            <span>{badgeLabel}</span>
          )}
        </div>

        {children}
      </article>
    </div>
  );
}
