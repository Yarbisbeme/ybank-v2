'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronLeft } from 'lucide-react';
import { BankEmailsTabPanel } from '@/components/settings/BankEmailsTabPanel';

/** Bank emails setup, opened from Movimientos (plan step 7; it was a tab in Ajustes). */
export default function TransactionEmailsPage() {
  const t = useTranslations('movements.emails');
  return (
    // The panel keeps its own side padding (it was a full-width tab): the page's is cancelled, and
    // the heading takes the panel's width and padding so both line up.
    <div className="-mx-5 md:-mx-6 lg:-mx-10 flex flex-1 flex-col">
      <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 flex flex-col gap-1">
        <Link
          href="/transactions"
          data-testid="bank-emails-back"
          className="inline-flex min-h-11 w-fit items-center gap-1 small text-ink-2 hover:text-ink"
        >
          <ChevronLeft size={16} strokeWidth={2} aria-hidden />
          {t('back')}
        </Link>
        <h1 className="title-l text-ink">{t('title')}</h1>
      </div>
      <BankEmailsTabPanel />
    </div>
  );
}
