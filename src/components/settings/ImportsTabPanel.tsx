'use client';

import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { enUS, es } from 'date-fns/locale';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight } from 'lucide-react';
import { Skeleton } from '@/components/atoms';
import { useIngestionArrivals } from '@/hooks/useIngestion';
import { forwardingStatus } from '@/lib/ingestion';
import { cn } from '@/lib/utils';

const ROW =
  'flex min-h-14 items-center justify-between gap-3 py-3 text-left transition-colors duration-150 hover:text-ink focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 rounded-control';

function DoorRow({ href, title, hint, testId }: { href: string; title: string; hint?: string; testId: string }) {
  return (
    <Link href={href} data-testid={testId} className={ROW}>
      <span className="min-w-0">
        <span className="block body text-ink">{title}</span>
        {hint ? <span className="block small text-ink-2">{hint}</span> : null}
      </span>
      <ChevronRight size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-2" />
    </Link>
  );
}

/**
 * Ajustes, «Importar» (Ajustes critique point 4, approved 2026-12-21): the bank emails and the
 * two imports are found here too. Each row opens the owner's own screens as they are (Correos
 * del banco under Movimientos, Importar under Cuentas); nothing here copies or replaces them.
 */
export function ImportsTabPanel() {
  const t = useTranslations('prefs.imports');
  const locale = useLocale();
  const arrivals = useIngestionArrivals();
  const status = arrivals.data ? forwardingStatus(arrivals.data) : null;
  const since = (iso: string) =>
    formatDistanceToNow(new Date(iso), { addSuffix: true, locale: locale === 'en' ? enUS : es });

  return (
    <div className="flex flex-col gap-10">
      <section aria-labelledby="settings-imports-emails" className="flex flex-col gap-3">
        <div>
          <h2 id="settings-imports-emails" className="title-s text-ink">{t('emailsTitle')}</h2>
          <p className="small text-ink-2">{t('emailsHint')}</p>
        </div>
        <div className="flex flex-col divide-y divide-line border-y border-line">
          <div
            className="flex min-h-14 items-center gap-2.5 py-3"
            data-testid="settings-imports-email-status"
            data-state={arrivals.isError ? 'error' : (status?.kind ?? 'loading')}
            aria-live="polite"
          >
            {arrivals.isError ? (
              <span className="small text-ink-2">{t('emailsError')}</span>
            ) : !status ? (
              <Skeleton variant="line" className="h-5 w-44" />
            ) : (
              <>
                <span
                  aria-hidden
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-chip',
                    status.kind === 'receiving' ? 'bg-credit' : status.kind === 'gmail_confirmation' ? 'bg-pending' : 'bg-line-strong',
                  )}
                />
                <span className="min-w-0">
                  <span className="block body-strong text-ink">
                    {status.kind === 'receiving'
                      ? t('emailsReceiving')
                      : status.kind === 'gmail_confirmation'
                        ? t('emailsConfirm')
                        : t('emailsWaiting')}
                  </span>
                  {status.kind === 'receiving' ? (
                    <span className="block small text-ink-2">{t('emailsLast', { when: since(status.lastReceivedAt) })}</span>
                  ) : null}
                </span>
              </>
            )}
          </div>
          <DoorRow href="/transactions/emails" title={t('emailsOpen')} testId="settings-imports-emails" />
        </div>
      </section>

      <section aria-labelledby="settings-imports-files" className="flex flex-col gap-3">
        <div>
          <h2 id="settings-imports-files" className="title-s text-ink">{t('importTitle')}</h2>
          <p className="small text-ink-2">{t('importHint')}</p>
        </div>
        <div className="flex flex-col divide-y divide-line border-y border-line">
          <DoorRow
            href="/accounts/import"
            title={t('statement')}
            hint={t('statementHint')}
            testId="settings-imports-statement"
          />
          <DoorRow
            href="/accounts/import-accounts"
            title={t('sheet')}
            hint={t('sheetHint')}
            testId="settings-imports-sheet"
          />
        </div>
      </section>
    </div>
  );
}
