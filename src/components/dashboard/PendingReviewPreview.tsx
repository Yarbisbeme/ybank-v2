'use client';

import { ArrowRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useInstitutions } from '@/hooks/useCatalogs';
import { usePendingReviews } from '@/hooks/useIngestion';
import { reviewPreview, type ReviewPreviewItem } from '@/lib/review-queue';
import { rdDateOf } from '@/lib/rd-date';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useInboxStore } from '@/store/useInboxStore';
import { formatMoney, type CurrencyCode } from '@/components/atoms';

/**
 * "Por revisar" on Inicio (tablet and desktop), under "Crédito": what came from the bank but does
 * not count in the figures yet. Nothing to review, no section.
 */
export default function PendingReviewPreview() {
  const t = useTranslations('home');
  const locale = useLocale();
  const { data: rows = [] } = usePendingReviews();
  const { data: banks = [] } = useInstitutions();
  const openInbox = useInboxStore((s) => s.openInbox);

  const { total, items } = reviewPreview(rows, banks);
  if (total === 0) return null;

  // Same calendar as the emails' dates (reviewItemView): the Dominican one, not the browser's.
  const now = new Date();
  const today = rdDateOf(now.toISOString());
  const yesterday = rdDateOf(new Date(now.getTime() - 86_400_000).toISOString());
  const dayFormat = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'short' });
  const when = (iso: string) => {
    if (iso === today) return t('today');
    if (iso === yesterday) return t('yesterday');
    const [y, m, d] = iso.split('-').map(Number);
    return dayFormat.format(new Date(y, m - 1, d));
  };
  const amountText = (item: ReviewPreviewItem) => {
    if (item.amount === null) return null;
    const sign = item.direction === 'in' ? '+ ' : item.direction === 'out' ? '− ' : '';
    return sign + formatMoney(item.amount, { currency: item.currency as CurrencyCode });
  };
  const title = t('reviewTitle', { count: total });

  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="title text-ink">{title}</h2>
        <button
          type="button"
          onClick={openInbox}
          className="small text-ink-2 hover:text-ink transition-colors inline-flex items-center gap-1 whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          <span>{t('openInbox')}</span>
          <ArrowRight size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      <p data-testid="review-note" className="caption text-pending font-medium">{t('reviewNote')}</p>

      <ul className="flex flex-col">
        {items.map((item) => (
          <li
            key={item.id}
            data-testid="review-item"
            data-direction={item.direction ?? undefined}
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 py-3 border-b border-line last:border-b-0"
          >
            <span data-testid="review-item-title" className="small font-semibold text-ink truncate">
              {item.title ?? t('reviewUntitled')}
            </span>
            <span data-testid="review-item-amount" className="small text-ink-2 tabular-nums whitespace-nowrap text-right">
              {amountText(item)}
            </span>
            <span data-testid="review-item-from" data-bank={item.bankName ?? undefined} data-date={item.date ?? undefined} className="col-span-2 caption text-ink-2">
              {item.bankName
                ? t('reviewFrom', { bank: item.bankName, when: when(item.date) })
                : t('reviewFromUnknown', { when: when(item.date) })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
