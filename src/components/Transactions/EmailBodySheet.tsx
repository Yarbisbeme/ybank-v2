'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Button, Skeleton } from '@/components/atoms';
import { Sheet } from '@/components/organisms';
import { useInboundEmailBody } from '@/hooks/useIngestion';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';

/**
 * "Ver correo" (doc 06 §3.3): the bank email behind a receipt or notice, so the person can trust
 * what the Buzón read. Visible text only, shown as plain text (never HTML); nothing to confirm
 * or dismiss here. One sheet for the whole Buzón, opened from any item through this context.
 */
const ViewEmailContext = createContext<((emailId: string) => void) | null>(null);

export function ViewEmailProvider({ children }: { children: ReactNode }) {
  const [emailId, setEmailId] = useState<string | null>(null);
  return (
    <ViewEmailContext.Provider value={setEmailId}>
      {children}
      <EmailBodySheet emailId={emailId} onClose={() => setEmailId(null)} />
    </ViewEmailContext.Provider>
  );
}

/** A quiet link next to an item's date; it never competes with the item's main action. */
export function ViewEmailButton({ emailId }: { emailId: string }) {
  const open = useContext(ViewEmailContext);
  const t = useTranslations('inbox');
  if (!open) return null;
  return (
    <button
      type="button"
      onClick={() => open(emailId)}
      onPointerDown={(event) => event.stopPropagation()}
      className="label text-action hover:underline cursor-pointer rounded-chip px-1 -mx-1 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      {t('viewEmail')}
    </button>
  );
}

function EmailBodySheet({ emailId, onClose }: { emailId: string | null; onClose: () => void }) {
  const t = useTranslations('inbox.email');
  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const { data, isLoading, isError, error, refetch } = useInboundEmailBody(emailId);

  const received = data?.receivedAt
    ? new Intl.DateTimeFormat(INTL_LOCALE[locale], {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'America/Santo_Domingo',
      }).format(new Date(data.receivedAt))
    : null;

  return (
    <Sheet open={Boolean(emailId)} onClose={onClose} title={t('title')} size="md">
      {isLoading ? (
        <div role="status" aria-label={t('loading')} className="flex flex-col gap-2.5">
          <Skeleton variant="line" className="w-2/3" />
          <Skeleton variant="line" className="w-1/2" />
          <Skeleton variant="line" className="w-full mt-3" />
          <Skeleton variant="line" className="w-full" />
          <Skeleton variant="line" className="w-4/5" />
        </div>
      ) : isError ? (
        <div className="flex flex-col items-start gap-3">
          <p className="body-strong text-ink">{t('error')}</p>
          {error?.message ? <p className="small text-ink-2">{error.message}</p> : null}
          <Button variant="secondary" size="sm" onClick={() => void refetch()}>
            {tc('retry')}
          </Button>
        </div>
      ) : data ? (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 small">
            <dt className="text-ink-2">{t('from')}</dt>
            <dd className="text-ink break-all">{data.from ?? '—'}</dd>
            <dt className="text-ink-2">{t('subject')}</dt>
            <dd className="text-ink">{data.subject ?? t('noSubject')}</dd>
            {received ? (
              <>
                <dt className="text-ink-2">{t('received')}</dt>
                <dd className="text-ink tabular-nums">{received}</dd>
              </>
            ) : null}
          </dl>

          <div className="border-t border-line pt-4">
            {data.text ? (
              // Plain text on purpose: the bank's HTML never reaches the page.
              <pre
                data-testid="inbound-email-text"
                className="whitespace-pre-wrap break-words font-sans body text-ink"
              >
                {data.text}
              </pre>
            ) : (
              <div className="flex flex-col gap-1">
                <p className="body-strong text-ink">{t('unavailable')}</p>
                <p className="small text-ink-2">{t('unavailableBody')}</p>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </Sheet>
  );
}
