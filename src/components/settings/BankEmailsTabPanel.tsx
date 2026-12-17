'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { enUS, es } from 'date-fns/locale';
import { useLocale, useTranslations } from 'next-intl';
import { useTheme } from '@teispace/next-themes';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { AchievementBadge, BankMark, Button, Skeleton, YMark } from '@/components/atoms';
import { Segmented } from '@/components/molecules';
import { CARD_PALETTE, getCardLuminance, hexToWash } from '@/components/organisms/y-card';
import { useAccounts, useInstitutions } from '@/hooks/useCatalogs';
import { useIngestionAddress, useIngestionArrivals } from '@/hooks/useIngestion';
import {
  EMAIL_PROVIDERS,
  domainRowsForPerson,
  enrichedBanksForPerson,
  gmailFilterForBanks,
  providerProgress,
  providerSteps,
  visibleStatusForProvider,
  type EmailProvider,
} from '@/lib/bank-emails';
import { forwardingStatus, ingestionAddress } from '@/lib/ingestion';
import { cn } from '@/lib/utils';
import { INGESTION_EMAIL_DOMAIN } from '@/shared/config/app';

const COPIED_MS = 2000;
const emptySubscribe = () => () => {};

/** Copies a text and reports honest state; if clipboard refuses, never pretends success. */
function useCopy() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async (key: string, value: string): Promise<boolean> => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setFailedKey(null);
      setCopiedKey(key);
      timer.current = setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, COPIED_MS);
      return true;
    } catch {
      setCopiedKey(null);
      setFailedKey(key);
      return false;
    }
  };

  const resetError = () => setFailedKey(null);

  return { copiedKey, failedKey, copy, resetError };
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

/** Safe accent hex for light/dark tile washes without using arbitrary raw hex literals. */
function bankWashHex(brandColor: string, isDark: boolean): string {
  const lum = getCardLuminance(brandColor);
  if (isDark && lum < 45) return CARD_PALETTE.ultramar;
  if (!isDark && lum > 195) return CARD_PALETTE.oro;
  return brandColor;
}

/**
 * "Correos del banco" (doc 06 §3.3): tactile YBank postal pass + provider guide
 * (Gmail, Outlook, Otro correo) powered by real institution logos and DB arrival honesty.
 */
export function BankEmailsTabPanel() {
  const address = useIngestionAddress();
  const arrivals = useIngestionArrivals();
  const { data: accounts = [] } = useAccounts();
  const { data: institutions = [] } = useInstitutions();
  const t = useTranslations('prefs.emails');
  const locale = useLocale();

  const { resolvedTheme } = useTheme();
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const isDark = isHydrated && resolvedTheme === 'dark';

  const [userProvider, setUserProvider] = useState<EmailProvider | null>(null);
  const [deselectedBankIds, setDeselectedBankIds] = useState<Set<string>>(() => new Set());
  const [copiedDomains, setCopiedDomains] = useState<Set<string>>(() => new Set());
  const [showOtherBanks, setShowOtherBanks] = useState(false);
  const [stepsExpandedWhenReceiving, setStepsExpandedWhenReceiving] = useState(false);

  const { copiedKey, failedKey, copy, resetError } = useCopy();

  const email = ingestionAddress(address.data, INGESTION_EMAIL_DOMAIN);
  const rawStatus = arrivals.data ? forwardingStatus(arrivals.data) : null;
  const provider: EmailProvider = userProvider ?? 'gmail';
  const visibleStatus = visibleStatusForProvider(provider, rawStatus);
  const progress = providerProgress(provider, visibleStatus);

  const { banks, notRead } = useMemo(
    () => enrichedBanksForPerson(accounts, institutions),
    [accounts, institutions],
  );
  const { yoursDomains, otherDomains } = useMemo(() => domainRowsForPerson(banks), [banks]);

  const yoursCount = useMemo(() => banks.filter((b) => b.yours).length, [banks]);
  const selectedBankIds = useMemo(
    () => new Set(banks.filter((b) => !deselectedBankIds.has(b.id)).map((b) => b.id)),
    [banks, deselectedBankIds],
  );
  const gmailFilter = useMemo(() => gmailFilterForBanks(selectedBankIds), [selectedBankIds]);
  const isAllSelected = deselectedBankIds.size === 0;
  const isOnlyYours =
    yoursCount > 0 &&
    banks.every((b) => (b.yours ? !deselectedBankIds.has(b.id) : deselectedBankIds.has(b.id)));

  const hasOwnDomains = yoursDomains.length > 0;
  const visibleDomainRows = useMemo(
    () => (hasOwnDomains && !showOtherBanks ? yoursDomains : [...yoursDomains, ...otherDomains]),
    [hasOwnDomains, showOtherBanks, yoursDomains, otherDomains],
  );
  const trackedDomainRows = hasOwnDomains ? yoursDomains : otherDomains;
  const copiedTrackedCount = trackedDomainRows.filter((d) => copiedDomains.has(d.domain)).length;

  const since = (iso: string) =>
    formatDistanceToNow(new Date(iso), { addSuffix: true, locale: locale === 'en' ? enUS : es });

  const isReceiving = rawStatus?.kind === 'receiving';
  const isGmailConfirmPending = visibleStatus?.kind === 'gmail_confirmation';
  // Until the status is known, neither the steps nor their collapse bar: painting the steps and
  // folding them away a moment later, once mail turns out to be arriving, made the page jump.
  const statusKnown = Boolean(arrivals.data) || arrivals.isError;
  const showWorkspace = statusKnown && (!isReceiving || stepsExpandedWhenReceiving);
  const steps = providerSteps(provider);

  const toggleBank = (id: string) => {
    resetError();
    setDeselectedBankIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAllBanks = () => {
    resetError();
    setDeselectedBankIds(new Set());
  };

  const handleSelectYoursOnly = () => {
    resetError();
    setDeselectedBankIds(new Set(banks.filter((b) => !b.yours).map((b) => b.id)));
  };

  const handleDomainTap = async (domain: string) => {
    const ok = await copy(`dom:${domain}`, domain);
    if (ok) {
      setCopiedDomains((prev) => new Set(prev).add(domain));
    }
  };

  const passButtonClass = isReceiving
    ? 'bg-white/12 text-white border-white/25 hover:bg-white/20 dark:bg-surface dark:text-ink dark:border-line-strong dark:hover:bg-surface-sunk'
    : '';

  return (
    <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 flex flex-col gap-6">
      {/* Objeto A — Pase postal YBank */}
      <section
        data-testid="bank-email-pass"
        data-tour="bank-email-address"
        aria-labelledby="bank-emails-title"
        className={cn(
          'rounded-panel border p-5 md:px-7 md:py-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.9fr)] lg:items-center gap-5 lg:gap-7',
          isReceiving
            ? 'ink-band dark:bg-surface-raised border-lime/40'
            : isGmailConfirmPending
              ? 'bg-pending/8 border-pending/35 dark:bg-pending/14 dark:border-pending/45'
              : 'bg-action-wash border-action/25',
        )}
      >
        <div className="flex flex-col">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-tile',
                isReceiving
                  ? 'bg-lime text-lime-ink'
                  : isGmailConfirmPending
                    ? 'bg-pending text-pending-ink'
                    : 'bg-action text-action-ink',
              )}
            >
              <YMark tone="current" size={20} />
            </span>
            <div className="flex flex-col gap-0.5">
              <h2
                id="bank-emails-title"
                className={cn('label', isReceiving ? 'text-inherit' : 'text-ink')}
              >
                {t('title')}
              </h2>
              <span className={cn('small', isReceiving ? 'ink-band-muted' : 'text-ink-2')}>
                {t('subtitle')}
              </span>
            </div>
          </div>

          <div className="mt-3">
            {address.isLoading ? (
              <Skeleton variant="tile" className="h-10 w-64 max-w-full" label={t('loading')} />
            ) : address.isError || !email ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line py-2.5">
                <span className="small text-ink-2">{t('loadError')}</span>
                <Button variant="ghost" size="sm" onClick={() => address.refetch()}>
                  {t('retry')}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
                <button
                  type="button"
                  data-testid="ingestion-address"
                  onClick={() => copy('address', email)}
                  aria-label={t('addressAria', { email })}
                  className={cn(
                    'border-0 bg-transparent p-0 text-left font-mono text-base md:text-xl leading-6 md:leading-7 font-semibold break-all cursor-pointer rounded-chip hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                    isReceiving ? 'text-inherit' : 'text-ink',
                  )}
                >
                  {email}
                </button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={
                    copiedKey === 'address' ? (
                      <Check size={14} strokeWidth={2} />
                    ) : (
                      <Copy size={14} strokeWidth={2} />
                    )
                  }
                  onClick={() => copy('address', email)}
                  className={cn(
                    passButtonClass,
                    copiedKey === 'address' &&
                      (isReceiving
                        ? 'border-lime text-lime'
                        : 'border-credit text-credit'),
                  )}
                >
                  {copiedKey === 'address' ? t('copied') : t('copy')}
                </Button>
              </div>
            )}

            {failedKey === 'address' ? (
              <p data-testid="copy-failed" className="small text-debit mt-1.5">{t('copyFailed')}</p>
            ) : null}
          </div>

          <p className={cn('small mt-2 max-w-prose', isReceiving ? 'ink-band-muted' : 'text-ink-2')}>
            {t('body')}
          </p>
        </div>

        <div
          aria-live="polite"
          data-testid="bank-email-status"
          data-state={arrivals.isError ? 'error' : (visibleStatus?.kind ?? 'loading')}
          className={cn(
            'flex flex-col items-start gap-2 pt-4 border-t lg:pt-0 lg:border-t-0 lg:border-l lg:pl-7',
            isReceiving ? 'ink-band-border' : 'border-line',
          )}
        >
          {arrivals.isError ? (
            <div className="flex flex-col items-start gap-2">
              <p className={cn('small', isReceiving ? 'ink-band-muted' : 'text-ink-2')}>
                {t('statusError')}
              </p>
              <Button variant="ghost" size="sm" data-testid="bank-email-status-retry" onClick={() => arrivals.refetch()}>
                {t('retry')}
              </Button>
            </div>
          ) : !visibleStatus ? (
            <Skeleton variant="line" className="h-5 w-44" label={t('loading')} />
          ) : visibleStatus.kind === 'receiving' ? (
            <>
              <AchievementBadge
                label={t('receivingBadge')}
                icon={<Check size={12} strokeWidth={2.4} />}
              />
              <p className="title-s text-inherit">{t('connectedHeading')}</p>
              <p data-testid="bank-email-last-received" className="small ink-band-muted">
                {t('receiving', { when: since(visibleStatus.lastReceivedAt) })}
              </p>
            </>
          ) : visibleStatus.kind === 'gmail_confirmation' ? (
            <>
              <p className="title-s text-pending">{t('confirmationArrived')}</p>
              {visibleStatus.confirmationUrl ? (
                <>
                  <p className="small text-ink-2">{t('confirmationBody')}</p>
                  {/* Gmail's own page; nothing of the app goes with it (noopener noreferrer). */}
                  <a
                    data-testid="gmail-confirm-link"
                    href={visibleStatus.confirmationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-control bg-action px-4 body-strong text-action-ink hover:bg-action-press focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                  >
                    <span>{t('confirmInGmail')}</span>
                    <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
                  </a>
                </>
              ) : (
                <p data-testid="gmail-check-manually" className="small text-ink-2">{t('gmailCheck')}</p>
              )}
            </>
          ) : (
            <>
              <p className="title-s text-ink">{t('waitingHeading')}</p>
              <p className="small text-ink-2">{t('waiting')}</p>
            </>
          )}
        </div>
      </section>

      {/* Receiving collapse / expand bar */}
      {isReceiving ? (
        <div
          data-testid="receiving-collapsed-row"
          className="flex flex-wrap items-center justify-between gap-3 border-y border-line py-3.5"
        >
          <p className="small text-ink-2">
            {stepsExpandedWhenReceiving ? t('receivingExpandedNote') : t('receivingCollapsedNote')}
          </p>
          <Button
            variant="secondary"
            size="sm"
            aria-expanded={stepsExpandedWhenReceiving}
            onClick={() => setStepsExpandedWhenReceiving((prev) => !prev)}
          >
            {stepsExpandedWhenReceiving ? t('hideSteps') : t('showSteps')}
          </Button>
        </div>
      ) : null}

      {/* Objeto B — Tablero de bancos + Guía por proveedor */}
      {showWorkspace ? (
        <section aria-labelledby="bank-emails-workspace" className="flex flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-3.5">
            <div>
              <h3 id="bank-emails-workspace" className="title-s text-ink">
                {t('workspaceTitle')}
              </h3>
              <p className="small text-ink-2 mt-0.5">{t(`providerSubtitles.${provider}`)}</p>
            </div>

            <div data-testid="email-provider-tabs">
              <Segmented<EmailProvider>
                aria-label={t('providerSelectorLabel')}
                value={provider}
                onChange={(next) => {
                  resetError();
                  setUserProvider(next);
                }}
                className="dark:bg-surface-raised dark:border dark:border-line-strong"
                options={EMAIL_PROVIDERS.map((value) => ({
                  value,
                  label: t(`providers.${value}`),
                }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-7 lg:gap-9 items-start">
            {/* Left column: Bank selector (Gmail) or 1-tap domain tiles (Outlook / Other) */}
            <div className="flex flex-col gap-3.5 min-w-0">
              {provider === 'gmail' ? (
                <>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="title-s text-ink">{t('banksFilterTitle')}</h4>
                    {yoursCount > 0 && yoursCount < banks.length ? (
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          data-testid="gmail-preset-all"
                          onClick={handleSelectAllBanks}
                          className={cn(
                            'small cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                            isAllSelected
                              ? 'text-ink font-semibold no-underline'
                              : 'text-ink-2 underline underline-offset-4 hover:text-ink',
                          )}
                        >
                          {t('presetAll', { count: banks.length })}
                        </button>
                        <button
                          type="button"
                          data-testid="gmail-preset-yours"
                          onClick={handleSelectYoursOnly}
                          className={cn(
                            'small cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                            isOnlyYours
                              ? 'text-ink font-semibold no-underline'
                              : 'text-ink-2 underline underline-offset-4 hover:text-ink',
                          )}
                        >
                          {t('presetYours', { count: yoursCount })}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div data-testid="gmail-bank-toggles" className="grid grid-cols-2 gap-2">
                    {banks.map((bank) => {
                      const pressed = selectedBankIds.has(bank.id);
                      const washHex = bankWashHex(bank.brandColor, isDark);
                      return (
                        <button
                          key={bank.id}
                          type="button"
                          data-bank-id={bank.id}
                          aria-pressed={pressed}
                          onClick={() => toggleBank(bank.id)}
                          style={
                            pressed
                              ? {
                                  backgroundColor: hexToWash(washHex, isDark ? 0.2 : 0.1),
                                  borderColor: hexToWash(washHex, isDark ? 0.6 : 0.45),
                                }
                              : undefined
                          }
                          className={cn(
                            'flex items-center justify-between gap-2 min-h-11 px-2.5 py-2 rounded-control border text-left cursor-pointer transition-[background-color,border-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                            pressed
                              ? 'border-solid text-ink'
                              : 'border-dashed border-line-strong bg-surface-sunk text-ink-2 hover:border-ink-2 hover:text-ink',
                          )}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <BankMark
                              name={bank.name}
                              logoUrl={bank.logoUrl}
                              brandColor={bank.brandColor}
                              textTheme={bank.textTheme}
                              code={bank.code}
                              size="sm"
                              muted={!pressed}
                            />
                            <span
                              className={cn(
                                'small truncate',
                                pressed && bank.yours ? 'font-semibold text-ink' : undefined,
                              )}
                            >
                              {bank.name}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            style={pressed ? { color: washHex } : undefined}
                            className={cn(
                              'shrink-0 inline-flex transition-opacity duration-150',
                              pressed ? 'opacity-100' : 'opacity-0',
                            )}
                          >
                            <Check size={14} strokeWidth={2.4} />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="rounded-tile border border-line-strong bg-surface dark:bg-surface-raised p-3.5 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="small text-ink-2">{t('gmailFilterLabel')}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!gmailFilter}
                        leftIcon={
                          copiedKey === 'gmail-filter' ? (
                            <Check size={14} strokeWidth={2} />
                          ) : (
                            <Copy size={14} strokeWidth={2} />
                          )
                        }
                        onClick={() => gmailFilter && copy('gmail-filter', gmailFilter)}
                        className={cn(
                          copiedKey === 'gmail-filter' && 'border-credit text-credit',
                        )}
                      >
                        {copiedKey === 'gmail-filter' ? t('filterCopied') : t('copyFilter')}
                      </Button>
                    </div>
                    {gmailFilter ? (
                      <p
                        data-testid="gmail-filter"
                        className="font-mono text-sm leading-5 text-ink break-words select-all"
                      >
                        {gmailFilter}
                      </p>
                    ) : (
                      <p data-testid="gmail-filter" className="small text-pending">
                        {t('gmailFilterEmpty')}
                      </p>
                    )}
                    {failedKey === 'gmail-filter' ? (
                      <p data-testid="copy-failed" className="small text-debit">{t('copyFailed')}</p>
                    ) : null}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h4 className="title-s text-ink">{t('domainsTitle')}</h4>
                    {copiedTrackedCount > 0 ? (
                      <div className="inline-flex items-center gap-3">
                        <span
                          data-testid="domains-copied-count"
                          data-copied={copiedTrackedCount}
                          data-total={trackedDomainRows.length}
                          className="small text-credit"
                        >
                          {t('domainsCopiedCount', {
                            copied: copiedTrackedCount,
                            total: trackedDomainRows.length,
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            resetError();
                            setCopiedDomains(new Set());
                          }}
                          className="small text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip"
                        >
                          {t('domainsReset')}
                        </button>
                      </div>
                    ) : (
                      <span className="small text-ink-2">{t('domainsTapHint')}</span>
                    )}
                  </div>

                  <div data-testid="bank-domains-list" className="flex flex-col gap-2">
                    {visibleDomainRows.map((row) => {
                      const isDone = copiedDomains.has(row.domain);
                      const washHex = bankWashHex(row.brandColor, isDark);
                      return (
                        <button
                          key={row.domain}
                          type="button"
                          data-domain={row.domain}
                          onClick={() => handleDomainTap(row.domain)}
                          style={
                            !isDone && row.yours
                              ? { borderColor: hexToWash(washHex, isDark ? 0.55 : 0.42) }
                              : undefined
                          }
                          className={cn(
                            'w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-control border text-left cursor-pointer transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                            isDone
                              ? 'border-credit bg-credit/10 dark:bg-credit/18'
                              : 'border-line-strong bg-surface dark:bg-surface-raised hover:bg-surface-sunk hover:border-ink-2',
                          )}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <BankMark
                              name={row.bankName}
                              logoUrl={row.logoUrl}
                              brandColor={row.brandColor}
                              textTheme={row.textTheme}
                              code={row.code}
                              size="md"
                            />
                            <span className="flex flex-col min-w-0">
                              <span className="font-mono small text-ink break-words">
                                {row.domain}
                              </span>
                              <span
                                className={cn(
                                  'label',
                                  row.yours ? 'text-ink font-semibold' : 'text-ink-2 font-medium',
                                )}
                              >
                                {row.bankName}
                              </span>
                            </span>
                          </span>

                          <span
                            className={cn(
                              'shrink-0 inline-flex items-center gap-1.5 label',
                              isDone ? 'text-credit' : 'text-ink-2 font-medium',
                            )}
                          >
                            {isDone ? (
                              <>
                                <Check size={14} strokeWidth={2.4} />
                                <span>{t('domainCopied')}</span>
                              </>
                            ) : (
                              <>
                                <Copy size={14} strokeWidth={2} />
                                <span>{t('copy')}</span>
                              </>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {failedKey?.startsWith('dom:') ? (
                    <p data-testid="copy-failed" className="small text-debit">{t('copyFailed')}</p>
                  ) : null}

                  {hasOwnDomains && otherDomains.length > 0 ? (
                    <div>
                      <button
                        type="button"
                        aria-expanded={showOtherBanks}
                        onClick={() => setShowOtherBanks((prev) => !prev)}
                        className="small text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip"
                      >
                        {showOtherBanks
                          ? t('otherBanksHide')
                          : t('otherBanksShow', { count: banks.length - yoursCount })}
                      </button>
                    </div>
                  ) : null}
                </>
              )}

              {notRead.length > 0 ? (
                <div
                  data-testid="banks-not-read"
                  data-banks={notRead.map((bank) => bank.name).join(',')}
                  className="flex flex-wrap items-center gap-2 pt-1"
                >
                  {notRead.map((bank) => (
                    <BankMark
                      key={bank.name}
                      name={bank.name}
                      logoUrl={bank.logoUrl}
                      brandColor={bank.brandColor}
                      textTheme={bank.textTheme}
                      code={bank.code}
                      size="xs"
                    />
                  ))}
                  <p className="small text-ink-2">
                    {t.rich('notRead', {
                      list: () => (
                        <NameList items={notRead.map((bank) => ({ name: bank.name, strong: true }))} />
                      ),
                    })}
                  </p>
                </div>
              ) : null}
            </div>

            {/* Right column: Provider-specific ordered steps */}
            <div className="flex flex-col gap-3.5 min-w-0">
              <h4 className="title-s text-ink">{t(`stepsHeadings.${provider}`)}</h4>

              <ol data-testid="forwarding-steps-list" className="border-t border-line flex flex-col">
                {steps.map((step, index) => {
                  const isDone = progress.done.includes(step);
                  const isCurrent = progress.current === step;
                  const desc =
                    step === 'confirm' && isGmailConfirmPending
                      ? t('stepDetails.confirm.descArrived')
                      : t(`stepDetails.${step}.desc`);

                  return (
                    <li
                      key={step}
                      aria-current={isCurrent ? 'step' : undefined}
                      className="flex gap-3 border-b border-line py-3.5"
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-chip border label tabular-nums',
                          isDone
                            ? 'border-credit/50 bg-credit/12 text-credit'
                            : isCurrent
                              ? 'border-action bg-action text-action-ink font-bold'
                              : 'border-line-strong bg-surface-sunk dark:bg-surface-raised text-ink-2',
                        )}
                      >
                        {isDone ? (
                          <Check size={14} strokeWidth={2.4} role="img" aria-label={t('stepDone')} />
                        ) : (
                          index + 1
                        )}
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <p className={cn('small font-semibold', isDone ? 'text-ink-2 font-medium' : 'text-ink')}>
                          {t(`stepDetails.${step}.title`)}
                        </p>
                        <p className="small text-ink-2 font-normal">{desc}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>

              <p className="small text-ink-2 font-normal">{t('manualTestTip')}</p>
              <p
                data-testid="forwarding-phone-note"
                data-provider={provider}
                className="small text-ink-2 font-normal border-t border-line pt-3 md:hidden"
              >
                {t(`phoneByProvider.${provider}`)}
              </p>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
