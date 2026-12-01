'use client';

import { useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { enUS, es } from 'date-fns/locale';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { useIngestionAddress, useIngestionArrivals } from '@/hooks/useIngestion';
import { forwardingStatus, ingestionAddress } from '@/lib/ingestion';
import { INGESTION_EMAIL_DOMAIN } from '@/shared/config/app';
import { cn } from '@/lib/utils';

const GMAIL_STEPS = ['forward', 'confirm', 'filter', 'onlyNew'] as const;

/**
 * "Correos del banco" (doc 06 §3.3): the person's forwarding address and how to set Gmail up.
 * The status only claims what really arrived; the email contents are never shown here.
 */
export function BankEmailsTabPanel() {
  const address = useIngestionAddress();
  const arrivals = useIngestionArrivals();
  const t = useTranslations('prefs.emails');
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const email = ingestionAddress(address.data, INGESTION_EMAIL_DOMAIN);

  const copy = async () => {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const status = arrivals.data ? forwardingStatus(arrivals.data) : null;
  const since = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true, locale: locale === 'en' ? enUS : es });

  return (
    <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      <section aria-labelledby="bank-emails-title" className="lg:col-span-7 flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="bank-emails-title" className="title text-ink">{t('title')}</h2>
          <p className="body text-ink-2">
            {t('body')}
          </p>
        </div>

        {address.isLoading ? (
          <Skeleton variant="tile" className="h-14 w-full" label={t('loading')} />
        ) : address.isError || !email ? (
          <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
            <span className="small text-ink-2">{t('loadError')}</span>
            <Button variant="ghost" size="sm" onClick={() => address.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 border-y border-line py-4">
            <span
              data-testid="ingestion-address"
              className="title-s font-mono text-ink break-all select-all flex-1 min-w-0"
            >
              {email}
            </span>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={2} />}
              onClick={copy}
            >
              {copied ? t('copied') : t('copy')}
            </Button>
          </div>
        )}

        <p
          aria-live="polite"
          className={cn('small', status?.kind === 'receiving' ? 'text-credit' : 'text-ink-2')}
        >
          {arrivals.isLoading || !status
            ? ' '
            : status.kind === 'waiting'
              ? t('waiting')
              : status.kind === 'gmail_confirmation'
                ? status.confirmationUrl
                  ? t('gmailConfirm')
                  : t('gmailCheck')
                : t('receiving', { when: since(status.lastReceivedAt) })}
        </p>

        {status?.kind === 'gmail_confirmation' && status.confirmationUrl ? (
          // Gmail's own page; nothing of the app goes with it (noopener noreferrer).
          <a
            href={status.confirmationUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center justify-center gap-2 self-start rounded-control bg-action px-4 body-strong text-action-ink hover:bg-action-press focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('confirmInGmail')}
            <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
          </a>
        ) : null}
      </section>

      <section aria-labelledby="bank-emails-steps" className="lg:col-span-5 flex flex-col gap-3">
        <h3 id="bank-emails-steps" className="title-s text-ink">{t('stepsTitle')}</h3>
        <ol className="flex flex-col gap-3">
          {GMAIL_STEPS.map((step, index) => (
            <li key={step} className="flex gap-3">
              <span className="title-s text-ink-2 tabular-nums w-5 shrink-0">{index + 1}</span>
              <span className="body text-ink">{t(`steps.${step}`)}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
