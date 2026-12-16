'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { useInboundEmailBody } from '@/hooks/useIngestion';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import type { Locale } from '@/shared/i18n/locales';

/**
 * "Ver correo" (doc 06 §3.3): the bank email behind a receipt or notice, so the person can trust
 * what the Buzón read. It opens inside the Buzón itself (art-direction exam, "una sola capa"),
 * looks like an email (subject, sender and time, then its text) and is plain text, never HTML.
 * Nothing here confirms or dismisses anything.
 */
interface ViewEmail {
  emailId: string | null;
  open: (emailId: string) => void;
  close: () => void;
}

const ViewEmailContext = createContext<ViewEmail | null>(null);

/** Which email the Buzón shows. Kept by the Buzón (it swaps its list for the email). */
export function useViewEmailState(): ViewEmail {
  const [emailId, setEmailId] = useState<string | null>(null);
  // The link that opened it gets the focus back, like a sheet would return it.
  const opener = useRef<HTMLElement | null>(null);

  const open = useCallback((id: string) => {
    opener.current = document.activeElement as HTMLElement | null;
    setEmailId(id);
  }, []);
  const close = useCallback(() => {
    setEmailId(null);
    const target = opener.current;
    requestAnimationFrame(() => target?.focus());
  }, []);

  return { emailId, open, close };
}

export function ViewEmailProvider({ value, children }: { value: ViewEmail; children: ReactNode }) {
  return <ViewEmailContext.Provider value={value}>{children}</ViewEmailContext.Provider>;
}

export function useViewEmail(): ViewEmail | null {
  return useContext(ViewEmailContext);
}

/** A quiet link next to a receipt's date: ink, never the action blue that the main button owns. */
export function ViewEmailButton({ emailId }: { emailId: string }) {
  const view = useViewEmail();
  const t = useTranslations('inbox');
  if (!view) return null;
  return (
    <button
      type="button"
      onClick={() => view.open(emailId)}
      onPointerDown={(event) => event.stopPropagation()}
      className="label text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink hover:decoration-current cursor-pointer rounded-chip px-1 -mx-1 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
    >
      {t('viewEmail')}
    </button>
  );
}

/** The email, in place of what opened it (the Buzón's list, a receipt). The link or Escape goes back. */
export function InboundEmailView({ emailId, backLabel }: { emailId: string; backLabel?: string }) {
  const view = useViewEmail();
  const t = useTranslations('inbox.email');
  const tInbox = useTranslations('inbox');
  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const { data, isLoading, isError, error, refetch } = useInboundEmailBody(emailId);
  const backRef = useRef<HTMLButtonElement>(null);
  const close = view?.close;

  useEffect(() => {
    backRef.current?.focus();
  }, []);

  // Escape goes back to the list instead of closing the Buzón. Captured on window so it runs
  // before the sheet's own Escape (a document listener) and stops it there.
  useEffect(() => {
    if (!close) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  const received = data?.receivedAt
    ? new Intl.DateTimeFormat(INTL_LOCALE[locale], {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'America/Santo_Domingo',
      }).format(new Date(data.receivedAt))
    : null;

  return (
    <div className="flex flex-col gap-4">
      <button
        ref={backRef}
        type="button"
        onClick={close}
        className="self-start inline-flex items-center gap-1.5 small font-medium text-ink-2 hover:text-ink rounded-chip cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
      >
        <ArrowLeft size={16} strokeWidth={2} aria-hidden="true" />
        {backLabel ?? tInbox('title')}
      </button>

      <article
        aria-label={t('title')}
        className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4 sm:p-5"
      >
        {isLoading ? (
          <div role="status" aria-label={t('loading')} className="flex flex-col gap-2.5">
            <Skeleton variant="line" className="w-3/4" />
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
          <>
            <header className="flex flex-col gap-1 border-b border-line pb-3">
              <h3 className="title-s text-ink">{data.subject ?? t('noSubject')}</h3>
              <p className="small text-ink-2 flex flex-wrap gap-x-3">
                <span className="break-all" data-testid="inbound-email-from">{data.from ?? '—'}</span>
                {received ? <span className="tabular-nums">{received}</span> : null}
              </p>
            </header>
            {data.text ? (
              // Plain text on purpose: the bank's HTML never reaches the page.
              <pre data-testid="inbound-email-text" className="whitespace-pre-wrap break-words font-sans body text-ink">
                {data.text}
              </pre>
            ) : (
              <div className="flex flex-col gap-1" data-testid="inbound-email-unavailable">
                <p className="body-strong text-ink">{t('unavailable')}</p>
                <p className="small text-ink-2">{t('unavailableBody')}</p>
              </div>
            )}
          </>
        ) : null}
      </article>
    </div>
  );
}
