'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Camera, Check, ChevronDown, Plus } from 'lucide-react';
import { useTheme } from '@teispace/next-themes';
import type { Account, CurrencyCode } from '@/types';
import { cn } from '@/lib/utils';
import { primaryCardIdOf, visibleCards } from '@/lib/credit-card';
import { useCreditCardSummaries } from '@/hooks/useMetrics';
import { MD_UP, useMediaQuery } from '@/hooks/useMediaQuery';
import { useCardContinuityStore } from '@/store/useCardContinuityStore';
import { Button, formatMoney } from '@/components/atoms';
import { SharedCard } from '@/components/organisms/SharedCard';
import { cardMarkPattern, cardMarkStyle } from '@/components/organisms/card-mark';
import { MarkPattern } from '@/components/organisms/MarkPattern';
import {
  YCard,
  getAccountCardStyle,
  getCardWashAlpha,
  hexToWash,
  mapDbPatternToCardShape,
  resolveCardHex,
} from '@/components/organisms';

const emptySubscribe = () => () => { };

export interface SettingsHeroProps {
  fullName: string;
  email?: string | null;
  avatarUrl: string | null;
  accounts: Account[];
  primaryAccountId?: string | null;
  activeCurrency: CurrencyCode;
  monthlyGoal?: number;
  isUploading: boolean;
  onAvatarFileSelect: (file: File) => void;
  onSelectPrimaryAccount: (accountId: string) => void;
  onEditCard: (accountId: string) => void;
  onAddAccount: () => void;
}

/** Full-bleed identity and live primary-card stage matching Home and Accounts tonal wash. */
export function SettingsHero({
  fullName,
  email,
  avatarUrl,
  accounts,
  primaryAccountId,
  activeCurrency,
  monthlyGoal = 0,
  isUploading,
  onAvatarFileSelect,
  onSelectPrimaryAccount,
  onEditCard,
  onAddAccount,
}: SettingsHeroProps) {
  const t = useTranslations('prefs.hero');
  const isSettingsRoute = usePathname() === '/settings';
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  // Phones: the main account is a row with a small card (Ajustes critique point 2, 2026-12-21);
  // the full card already lives on Inicio and Cuentas and here it pushed the tabs off the screen.
  const isWide = useMediaQuery(MD_UP);
  const [canShareOut, setCanShareOut] = useState(false);
  const { resolvedTheme } = useTheme();
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const isDark = isHydrated && resolvedTheme === 'dark';
  const clearOpening = useCardContinuityStore((s) => s.clearOpening);
  const setFocused = useCardContinuityStore((s) => s.setFocused);

  // One card per card: the dollar side of a dual card is part of its card, not a card of its own.
  const cards = useMemo(() => visibleCards(accounts), [accounts]);
  const primaryCardId = primaryAccountId ? primaryCardIdOf(primaryAccountId, accounts) : null;
  const primaryAccount =
    cards.find((acc) => acc.id === primaryCardId) ?? cards[0] ?? null;
  // A credit card shows what Cuentas shows for it: available credit and both debts.
  const { faces: creditFaces } = useCreditCardSummaries(primaryAccount ? [primaryAccount] : []);
  const primaryAccountIdForShare = primaryAccount?.id ?? null;
  const markPattern = primaryAccount ? cardMarkPattern(primaryAccount.id, accounts) : null;
  const isFavoritePrimary = Boolean(
    primaryAccount && primaryCardId && primaryAccount.id === primaryCardId,
  );

  useEffect(() => {
    clearOpening();
    const frame = window.requestAnimationFrame(() => setCanShareOut(true));
    return () => window.cancelAnimationFrame(frame);
  }, [clearOpening]);

  useEffect(() => {
    if (canShareOut && isSettingsRoute) {
      setFocused(primaryAccountIdForShare);
    }
  }, [canShareOut, isSettingsRoute, primaryAccountIdForShare, setFocused]);

  const activeColor = primaryAccount
    ? primaryAccount.color || primaryAccount.institution?.brand_color_primary
    : undefined;

  const initials =
    fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || 'YB';

  return (
    <section
      aria-label={t('region')}
      data-tour="settings-hero"
      data-testid="settings-hero"
      style={{
        backgroundColor: hexToWash(activeColor ?? '', getCardWashAlpha(isDark)),
      }}
      className="w-full max-md:snap-start px-5 md:px-6 lg:px-10 pt-6 pb-5 md:pt-14 md:pb-7 lg:py-8 transition-colors duration-250"
    >
      <div className="mx-auto max-w-6xl grid grid-cols-1 gap-4 items-start md:flex md:flex-row md:items-center md:justify-center md:gap-10 lg:gap-14">
        <div className="w-full md:w-auto md:max-w-72 md:shrink-0 flex flex-row md:flex-col items-center md:text-center gap-4">
          <button
            type="button"
            disabled={isUploading}
            data-testid="settings-hero-avatar"
            aria-label={
              isUploading ? t('uploading') : t('changePhoto')
            }
            onClick={() => fileInputRef.current?.click()}
            className="group relative h-14 w-14 md:h-28 md:w-28 shrink-0 overflow-hidden rounded-tile border border-line-strong bg-surface flex items-center justify-center cursor-pointer disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {avatarUrl ? (
              <Image
                src={avatarUrl}
                alt={fullName || t('avatar')}
                width={112}
                height={112}
                unoptimized
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="title md:title-l text-ink">{initials}</span>
            )}

            <span
              aria-hidden="true"
              className={cn(
                'absolute inset-0 flex items-center justify-center bg-ink/75 text-canvas label transition-opacity duration-150',
                isUploading ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
              )}
            >
              {isUploading ? t('uploadingShort') : t('change')}
            </span>

            {!isUploading ? (
              <span
                aria-hidden="true"
                className="absolute bottom-1 right-1 md:bottom-1.5 md:right-1.5 flex h-6 w-6 md:h-7 md:w-7 items-center justify-center rounded-chip border border-line bg-surface text-ink transition-opacity duration-150 group-hover:opacity-0"
              >
                <Camera size={14} strokeWidth={2} />
              </span>
            ) : null}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png, image/jpeg, image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                onAvatarFileSelect(file);
              }
              event.target.value = '';
            }}
            className="hidden"
          />

          <div className="w-auto md:w-full md:flex-none min-w-0 flex flex-col gap-2 md:gap-3 md:items-center">
            <div className="w-full min-w-0">
              <h1 className="title md:title-l text-ink truncate">
                {fullName || t('user')}
              </h1>
              {email ? (
                <p className="small text-ink-2 truncate">{email}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-baseline justify-start md:justify-center gap-x-5 md:gap-x-6 gap-y-1.5 md:gap-y-2">
              <div className="flex flex-col md:items-center">
                <span className="label text-ink-2">{t('accounts')}</span>
                <span
                  data-testid="settings-hero-active-count"
                  data-count={cards.length}
                  className="body-strong text-ink tabular-nums"
                >
                  {t('active', { count: cards.length })}
                </span>
              </div>

              {/* No «Moneda» here (Ajustes critique point 3): the Moneda tab right below says it. */}
              {monthlyGoal > 0 ? (
                <div className="flex flex-col md:items-center">
                  <span className="label text-ink-2">{t('goal')}</span>
                  <span className="body-strong text-ink tabular-nums">
                    {formatMoney(monthlyGoal, { currency: activeCurrency })}
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="w-full md:w-84 md:shrink-0 flex flex-col items-stretch md:items-center gap-2.5">
          {primaryAccount ? (
            <>
              {isWide ? (
              <div className="w-full max-w-84" data-testid="settings-hero-card" data-account-id={primaryAccount.id}>
                <SharedCard
                  accountId={
                    isHydrated && isSettingsRoute && (isFavoritePrimary || canShareOut)
                      ? primaryAccount.id
                      : null
                  }
                >
                  <YCard
                    name={primaryAccount.name}
                    balance={primaryAccount.current_balance}
                    creditLimit={primaryAccount.credit_limit}
                    currency={primaryAccount.currency}
                    accountType={primaryAccount.type}
                    bankName={primaryAccount.institution?.name}
                    bankLogoUrl={primaryAccount.institution?.logo_url}
                    last4={primaryAccount.last_4_digits}
                    color={activeColor}
                    {...getAccountCardStyle(primaryAccount)}
                    shape={mapDbPatternToCardShape(
                      primaryAccount.custom_pattern ||
                      primaryAccount.institution?.card_pattern,
                      primaryAccount.type,
                    )}
                    creditFace={creditFaces.get(primaryAccount.id) ?? null}
                    isFavorite={isFavoritePrimary}
                    onClick={() => onEditCard(primaryAccount.id)}
                  />
                </SharedCard>
              </div>
              ) : (
              // Phones (Ajustes fix, 2026-12-22): the card is only its face, as big as the photo and on
              // the same left edge; its name sits beside it once, and «Cambiar» on the right.
              <div className="flex w-full items-center gap-4" data-testid="settings-hero-primary">
                <button
                  type="button"
                  data-testid="settings-hero-card"
                  data-account-id={primaryAccount.id}
                  aria-label={primaryAccount.name}
                  onClick={() => onEditCard(primaryAccount.id)}
                  style={cardMarkStyle(primaryAccount.id, accounts) ?? undefined}
                  className="relative h-[38px] w-14 shrink-0 overflow-hidden rounded-[6px] bg-line-strong cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  {markPattern ? <MarkPattern pattern={markPattern} /> : null}
                </button>
                <div className="min-w-0 flex-1 flex flex-col">
                  <span className="label text-ink-2">{t('primary')}</span>
                  <span className="body-strong text-ink truncate">{primaryAccount.name}</span>
                </div>
                {cards.length > 1 ? (
                  <button
                    type="button"
                    aria-expanded={isPickerOpen}
                    data-testid="settings-primary-change"
                    onClick={() => setIsPickerOpen((prev) => !prev)}
                    className="relative shrink-0 small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 after:absolute after:-inset-3 after:content-['']"
                  >
                    {t('changePrimary')}
                  </button>
                ) : null}
              </div>
              )}

              {cards.length > 1 ? (
                <div className="relative w-full max-w-84 flex flex-col items-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    rightIcon={
                      <ChevronDown
                        size={14}
                        strokeWidth={2}
                        className={cn(
                          'transition-transform duration-150',
                          isPickerOpen && 'rotate-180',
                        )}
                      />
                    }
                    aria-expanded={isPickerOpen}
                    data-testid="settings-primary-picker"
                    className="max-md:hidden"
                    onClick={() => setIsPickerOpen((prev) => !prev)}
                  >
                    {t('choosePrimary')}
                  </Button>

                  {isPickerOpen ? (
                    <div
                      role="listbox"
                      aria-label={t('selectPrimary')}
                      className="mt-2 w-full rounded-tile border border-line-strong bg-surface p-1.5 shadow-overlay flex flex-col gap-0.5"
                    >
                      <p className="px-2.5 py-1 label text-ink-2">
                        {t('primaryHint')}
                      </p>
                      {cards.map((acc) => {
                        const isCurrent = acc.id === primaryAccount.id;
                        const swatchHex = resolveCardHex(
                          acc.color || acc.institution?.brand_color_primary,
                        );

                        return (
                          <button
                            key={acc.id}
                            type="button"
                            role="option"
                            aria-selected={isCurrent}
                            data-testid="settings-primary-option"
                            data-account-id={acc.id}
                            onClick={() => {
                              setIsPickerOpen(false);
                              if (!isCurrent) {
                                onSelectPrimaryAccount(acc.id);
                              }
                            }}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-2 text-left small transition-colors duration-150 cursor-pointer',
                              isCurrent
                                ? 'bg-surface-sunk font-semibold text-ink'
                                : 'text-ink hover:bg-surface-sunk',
                            )}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span
                                aria-hidden="true"
                                style={{ backgroundColor: swatchHex }}
                                className="h-3 w-3 shrink-0 rounded-chip border border-line"
                              />
                              <span className="truncate">{acc.name}</span>
                            </span>

                            <span className="shrink-0 flex items-center gap-1 label text-ink-2">
                              {isCurrent ? (
                                <Check
                                  size={14}
                                  strokeWidth={2}
                                  className="text-action"
                                />
                              ) : (
                                acc.last_4_digits || acc.currency
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <div className="w-full max-w-84 rounded-panel border border-line bg-surface p-5 flex flex-col items-start gap-3">
              <p className="small text-ink-2">
                {t('empty')}
              </p>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus size={15} strokeWidth={2} />}
                onClick={onAddAccount}
              >
                {t('design')}
              </Button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
