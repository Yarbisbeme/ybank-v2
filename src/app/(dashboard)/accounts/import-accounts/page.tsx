'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronLeft } from 'lucide-react';
import { ImportAccountsTabPanel } from '@/components/settings/ImportAccountsTabPanel';

/** Create several accounts from a spreadsheet, opened from Cuentas (plan step 7; it was a tab in Ajustes). */
export default function ImportAccountsPage() {
  const t = useTranslations('cards');
  const tImport = useTranslations('prefs.import');
  return (
    // The panel keeps its own side padding (it was a full-width tab): the page's is cancelled, and
    // the heading takes the panel's width and padding so both line up.
    <div className="-mx-5 md:-mx-6 lg:-mx-10 flex flex-1 flex-col">
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 flex flex-col gap-1">
        <Link
          href="/accounts"
          data-testid="import-accounts-back"
          className="inline-flex min-h-11 w-fit items-center gap-1 small text-ink-2 hover:text-ink"
        >
          <ChevronLeft size={16} strokeWidth={2} aria-hidden />
          {t('importSheetBack')}
        </Link>
        <h1 id="import-accounts-title" className="title-l text-ink">
          {tImport('title')}
        </h1>
      </div>
      <ImportAccountsTabPanel titled={false} />
    </div>
  );
}
