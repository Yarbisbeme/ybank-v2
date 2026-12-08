'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { enUS, es } from 'date-fns/locale';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { Button, Skeleton } from '@/components/atoms';
import { useAccounts } from '@/hooks/useCatalogs';
import { useIngestionAddress, useIngestionArrivals } from '@/hooks/useIngestion';
import { forwardingStatus, ingestionAddress } from '@/lib/ingestion';
import { SETUP_STEPS, banksForPerson, setupProgress } from '@/lib/bank-emails';
import { gmailFilterQuery } from '@/features/ingestion/core/banks/catalog';
import { INGESTION_EMAIL_DOMAIN } from '@/shared/config/app';
import { cn } from '@/lib/utils';

const COPIED_MS = 2000;

/** Copies a text and says so for a moment; if the browser refuses, says that instead of pretending. */
function useCopy(text: string) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      timer.current = setTimeout(() => setState('idle'), COPIED_MS);
    } catch {
      setState('failed');
    }
  };
  return { state, copy };
}

function CopyLine({ value, label, copiedLabel, testId, tourId }: { value: string; label: string; copiedLabel: string; testId: string; tourId?: string }) {
  const t = useTranslations('prefs.emails');
  const { state, copy } = useCopy(value);
  return (
    <div className="flex flex-col gap-2">
      <div data-tour={tourId} className="flex flex-wrap items-center gap-3 border-y border-line py-3">
        <span data-testid={testId} className="font-mono text-sm leading-6 text-ink break-words select-all w-full min-w-0 sm:w-auto sm:flex-1">
          {value}
        </span>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={state === 'copied' ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={2} />}
          onClick={copy}
        >
          {state === 'copied' ? copiedLabel : label}
        </Button>
      </div>
      {state === 'failed' ? <p className="small text-ink-2">{t('copyFailed')}</p> : null}
    </div>
  );
}

/** Names joined the way the language joins them ("A, B y C"), the person's in bold. */
function NameList({ items }: { items: { name: string; strong?: boolean }[] }) {
  const locale = useLocale();
  let next = 0;
  return (
    <>
      {new Intl.ListFormat(locale, { type: 'conjunction' }).formatToParts(items.map((i) => i.name)).map((part, k) => {
        if (part.type !== 'element') return <span key={k}>{part.value}</span>;
        const item = items[next++];
        return item?.strong ? (
          <strong key={k} className="font-semibold text-ink">
            {part.value}
          </strong>
        ) : (
          <span key={k}>{part.value}</span>
        );
      })}
    </>
  );
}

/**
 * "Correos del banco" (doc 06 §3.3): set up Gmail once, step by step, each step with what it needs.
 * Only what arrived marks a step as done; the email contents are never shown here.
 */
export function BankEmailsTabPanel() {
  const address = useIngestionAddress();
  const arrivals = useIngestionArrivals();
  const { data: accounts = [] } = useAccounts();
  const t = useTranslations('prefs.emails');
  const locale = useLocale();
  const email = ingestionAddress(address.data, INGESTION_EMAIL_DOMAIN);

  const status = arrivals.data ? forwardingStatus(arrivals.data) : null;
  const progress = setupProgress(status);
  const { banks, notRead } = banksForPerson(accounts);
  const since = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true, locale: locale === 'en' ? enUS : es });

  return (
    <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 flex flex-col gap-6">
      <section aria-labelledby="bank-emails-title" className="flex flex-col gap-2">
        <h2 id="bank-emails-title" className="title text-ink">{t('title')}</h2>
        <p className="body text-ink-2">{t('body')}</p>

        {arrivals.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="small text-ink-2">{t('statusError')}</p>
            <Button variant="ghost" size="sm" onClick={() => arrivals.refetch()}>
              {t('retry')}
            </Button>
          </div>
        ) : (
          <p aria-live="polite" className={cn('small', status?.kind === 'receiving' ? 'text-credit' : 'text-ink-2')}>
            {!status
              ? ' '
              : status.kind === 'waiting'
                ? t('waiting')
                : status.kind === 'gmail_confirmation'
                  ? t('confirmationArrived')
                  : t('receiving', { when: since(status.lastReceivedAt) })}
          </p>
        )}
        <p className="small text-ink-2 md:hidden">{t('phone')}</p>
      </section>

      <section aria-labelledby="bank-emails-steps" className="flex flex-col gap-1">
        <h3 id="bank-emails-steps" className="title-s text-ink">{t('stepsTitle')}</h3>
        <ol className="flex flex-col">
          {SETUP_STEPS.map((step, index) => {
            const isDone = progress.done.includes(step);
            const isCurrent = progress.current === step;
            return (
              <li
                key={step}
                aria-current={isCurrent ? 'step' : undefined}
                className="flex gap-3 border-t border-line py-4 first:border-t-0"
              >
                <span className={cn('title-s tabular-nums w-5 shrink-0', isCurrent ? 'text-ink' : 'text-ink-2')}>
                  {isDone ? (
                    <Check size={18} strokeWidth={2} role="img" aria-label={t('stepDone')} className="mt-0.5 text-credit" />
                  ) : (
                    index + 1
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <p className={cn('body', isDone ? 'text-ink-2' : 'text-ink')}>{t(`steps.${step}`)}</p>

                  {step === 'forward' ? (
                    address.isLoading ? (
                      <Skeleton variant="tile" className="h-12 w-full" label={t('loading')} />
                    ) : address.isError || !email ? (
                      <div className="flex items-center justify-between gap-3 border-y border-line py-3">
                        <span className="small text-ink-2">{t('loadError')}</span>
                        <Button variant="ghost" size="sm" onClick={() => address.refetch()}>
                          {t('retry')}
                        </Button>
                      </div>
                    ) : (
                      <CopyLine value={email} label={t('copy')} copiedLabel={t('copied')} testId="ingestion-address" tourId="bank-email-address" />
                    )
                  ) : null}

                  {step === 'confirm' && status?.kind === 'gmail_confirmation' ? (
                    status.confirmationUrl ? (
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
                    ) : (
                      <p className="small text-ink-2">{t('gmailCheck')}</p>
                    )
                  ) : null}

                  {step === 'filter' ? (
                    <>
                      <CopyLine value={gmailFilterQuery()} label={t('copyFilter')} copiedLabel={t('filterCopied')} testId="gmail-filter" />
                      <p className="small text-ink-2">
                        {t.rich('banksRead', { list: () => <NameList items={banks.map((b) => ({ name: b.name, strong: b.yours }))} /> })}
                      </p>
                      {notRead.length > 0 ? (
                        <p className="small text-ink-2">
                          {t.rich('notRead', { list: () => <NameList items={notRead.map((name) => ({ name, strong: true }))} /> })}
                        </p>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
