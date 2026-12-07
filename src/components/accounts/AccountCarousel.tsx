'use client';

import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from '@teispace/next-themes';
import { useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, CreditCard, FileSpreadsheet, Plus } from 'lucide-react';
import type { Account } from '@/types';
import {
  useAccounts,
  useProfile,
  useUpdateProfile,
} from '@/hooks/useCatalogs';
import { useAccountMonthMetrics, useCreditCardSummaries } from '@/hooks/useMetrics';
import { visibleCards } from '@/lib/credit-card';
import { useMediaQuery, MD_UP } from '@/hooks/useMediaQuery';
import { useModalStore } from '@/store/useModalStore';
import { useCardContinuityStore } from '@/store/useCardContinuityStore';
import { SharedCard } from '@/components/organisms/SharedCard';
import { Button, IconButton, Skeleton, formatMoney } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import {
  CardStack,
  LiquidCard,
  YCard,
  getAccountCardStyle,
  getCardWashAlpha,
  hexToWash,
  mapDbPatternToCardShape,
} from '@/components/organisms';
import {
  computeAccountBarModel,
  createCarouselSelection,
  requestCarouselSelection,
  resolveCarouselIndex,
  sortAccountsByPrimary,
  syncCarouselSelectionFromProp,
  type CreditUsageTone,
} from './account-carousel';

const emptySubscribe = () => () => { };

const CREDIT_BAR_CLASSES: Record<CreditUsageTone, string> = {
  credit: 'bg-credit',
  pending: 'bg-pending',
  debit: 'bg-debit',
};

const CREDIT_TEXT_CLASSES: Record<CreditUsageTone, string> = {
  credit: 'text-credit',
  pending: 'text-pending',
  debit: 'text-debit',
};

export interface AccountCarouselProps {
  activeAccountId?: string | null;
  onActiveAccountChange?: (account: Account) => void;
  onActiveCardClick?: (account: Account) => void;
  title?: string;
  showFooterSummary?: boolean;
  showArrows?: boolean;
  quietAddAction?: boolean;
  layoutMode?: 'responsive' | 'stack';
  sideContent?: React.ReactNode;
}

/** Tinted wash accounts showcase matching YBank 2.0 desktop rail and mobile/stack CardStack. */
export default function AccountCarousel({
  activeAccountId,
  onActiveAccountChange,
  onActiveCardClick,
  title,
  showFooterSummary = true,
  showArrows = true,
  quietAddAction = false,
  layoutMode = 'responsive',
  sideContent,
}: AccountCarouselProps = {}) {
  const pathname = usePathname();
  const router = useRouter();
  const scrollRef = useRef<HTMLDivElement>(null);
  const openModal = useModalStore((state) => state.openModal);
  const { resolvedTheme } = useTheme();
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
  const isDark = isHydrated && resolvedTheme === 'dark';

  // Card continuity (SharedCard): only the visible layout may name a card. On
  // Inicio that is the card just tapped to open it, or the card coming back from
  // Cuentas; Cuentas always names the card in hand.
  const isDesktop = useMediaQuery(MD_UP);
  const t = useTranslations('cards');
  const tAccounts = useTranslations('accounts');
  const openingAccountId = useCardContinuityStore((s) => s.openingAccountId);
  const markOpening = useCardContinuityStore((s) => s.markOpening);
  const clearOpening = useCardContinuityStore((s) => s.clearOpening);
  const setFocused = useCardContinuityStore((s) => s.setFocused);
  // The card the user had in hand in Cuentas. Inicio names it while it is set
  // (the return flight) and starts selected on it.
  const focusedAccountId = useCardContinuityStore((s) => s.focusedAccountId);
  const [returningAccountId] = useState(() =>
    layoutMode === 'stack'
      ? null
      : useCardContinuityStore.getState().focusedAccountId,
  );
  useEffect(() => {
    if (layoutMode === 'stack') {
      // Arrived at Cuentas: Inicio is gone, so the mark has done its job. Leaving
      // it would make a later menu navigation from Inicio fly this card.
      clearOpening();
    } else {
      // Back on Inicio: the return flight was captured with the page. Forget the
      // card, or a later menu navigation to Cuentas would fly it as well.
      setFocused(null);
    }
  }, [layoutMode, clearOpening, setFocused]);

  const { data: accounts = [], isLoading: isLoadingAccounts } = useAccounts();
  const { data: profile, isLoading: isLoadingProfile } = useProfile();
  const updateProfileMutation = useUpdateProfile();
  const [selection, setSelection] = useState(() =>
    createCarouselSelection(activeAccountId, returningAccountId),
  );

  // Adjusting state during render (not in an effect) so a URL change made
  // outside the carousel is reflected without painting the stale card first.
  if ((activeAccountId ?? null) !== selection.syncedPropId) {
    setSelection(syncCarouselSelectionFromProp(selection, activeAccountId));
  }

  // The account just created comes to the front and fills with its colour. Only while this
  // carousel is on screen: one created before it was mounted is shown like any other.
  const newborn = useCardContinuityStore((s) => s.born);
  const [bornBefore] = useState(() => useCardContinuityStore.getState().born);
  const born = newborn === bornBefore ? null : newborn;
  const [welcomedId, setWelcomedId] = useState<string | null>(null);

  const primaryAccountId = profile?.primary_account_id;

  // A dual-currency card is shown once: its dollar side lives inside the primary.
  const sortedAccounts = useMemo(
    () => sortAccountsByPrimary(visibleCards(accounts), primaryAccountId),
    [accounts, primaryAccountId],
  );
  const { summaries, faces: creditFaces } = useCreditCardSummaries(sortedAccounts);

  const arrivedId =
    born && sortedAccounts.some((acc) => acc.id === born.accountId) ? born.accountId : null;
  if (arrivedId && arrivedId !== welcomedId) {
    setWelcomedId(arrivedId);
    setSelection((prev) =>
      requestCarouselSelection(prev, arrivedId, Boolean(onActiveAccountChange)),
    );
  }

  const safeIndex = resolveCarouselIndex(sortedAccounts, selection.selectedId);
  const activeAccount = sortedAccounts[safeIndex];

  // Cuentas keeps the store told which card is in hand. Arriving at Inicio from
  // anywhere else finds no partner for it, so nothing flies there either.
  const activeAccountIdInHand = activeAccount?.id ?? null;
  useEffect(() => {
    if (layoutMode === 'stack') {
      setFocused(activeAccountIdInHand);
      return;
    }

    if (
      pathname !== '/dashboard' ||
      !primaryAccountId ||
      activeAccountIdInHand !== primaryAccountId
    ) {
      return;
    }

    const handleSettingsNav = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('a[href="/settings"]')) {
        markOpening(activeAccountIdInHand);
      }
    };

    document.addEventListener('click', handleSettingsNav, true);
    return () => document.removeEventListener('click', handleSettingsNav, true);
  }, [
    layoutMode,
    pathname,
    primaryAccountId,
    activeAccountIdInHand,
    setFocused,
    markOpening,
  ]);

  // Complete monthly figures from Postgres (the table only holds one page of movements).
  const { data: activeMetrics } = useAccountMonthMetrics(activeAccount?.id);
  const activeMonthSummary = {
    monthSpend: activeMetrics?.month_spend ?? 0,
    monthCount: activeMetrics?.month_count ?? 0,
  };

  const scrollToCard = (index: number) => {
    const container = scrollRef.current;
    const child = container?.children[index] as HTMLElement | undefined;
    if (container && child) {
      const containerRect = container.getBoundingClientRect();
      const childRect = child.getBoundingClientRect();
      const targetLeft =
        container.scrollLeft + (childRect.left - containerRect.left) - 24;
      container.scrollTo({
        left: Math.max(0, targetLeft),
        behavior: 'smooth',
      });
    }
  };

  // Cuentas follows it in the URL; the desktop rail of Inicio scrolls to it.
  const showNewborn = useEffectEvent((accountId: string) => {
    const index = sortedAccounts.findIndex((acc) => acc.id === accountId);
    if (index < 0) return;
    scrollToCard(index);
    onActiveAccountChange?.(sortedAccounts[index]);
  });
  useEffect(() => {
    if (welcomedId) showNewborn(welcomedId);
  }, [welcomedId]);

  const selectAccount = (acc: Account) => {
    setSelection((prev) =>
      requestCarouselSelection(prev, acc.id, Boolean(onActiveAccountChange)),
    );
    onActiveAccountChange?.(acc);
  };

  const selectIndex = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(sortedAccounts.length - 1, nextIdx));
    scrollToCard(clamped);
    const nextAcc = sortedAccounts[clamped];
    if (nextAcc) {
      selectAccount(nextAcc);
    }
  };

  const handleActiveCardTrigger = (acc: Account) => {
    if (onActiveCardClick) {
      onActiveCardClick(acc);
      return;
    }
    // Marked before navigating so this card is named when Inicio is snapshotted.
    markOpening(acc.id);
    router.push(`/accounts?accountId=${acc.id}`);
  };

  const stepActive = (delta: -1 | 1) => {
    if (sortedAccounts.length === 0) {
      return;
    }
    const nextIdx = Math.max(
      0,
      Math.min(sortedAccounts.length - 1, safeIndex + delta),
    );
    if (nextIdx === safeIndex) {
      return;
    }
    selectIndex(nextIdx);
  };

  const handleToggleFavorite = (accountId: string) => {
    const nextPrimaryId =
      profile?.primary_account_id === accountId ? null : accountId;
    updateProfileMutation.mutate({ primary_account_id: nextPrimaryId });
  };

  if (isLoadingAccounts || isLoadingProfile) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Skeleton variant="card" label={t('loading')} />
        <Skeleton variant="card" className="hidden md:block" />
      </div>
    );
  }

  if (!activeAccount) {
    return (
      <div className="rounded-panel border border-line bg-surface p-4">
        <EmptyState
          icon={<CreditCard size={24} strokeWidth={2} />}
          title={t('emptyRegisteredTitle')}
          description={t('emptyRegisteredBody')}
          action={
            <Button
              variant="primary"
              leftIcon={<Plus size={16} strokeWidth={2} />}
              onClick={() => openModal('account')}
            >
              {t('design')}
            </Button>
          }
        />
      </div>
    );
  }

  const activeColor =
    activeAccount.color || activeAccount.institution?.brand_color_primary;
  const barModel = computeAccountBarModel(
    activeAccount,
    activeMonthSummary,
    summaries.get(activeAccount.id),
  );

  const handleStackSelect = (acc: Account) => {
    if (sortedAccounts.some((a) => a.id === acc.id)) {
      selectAccount(acc);
    }
  };

  const sharedStackProps = {
    accounts: sortedAccounts,
    activeAccountId: activeAccount.id,
    bare: true,
    onSelectAccount: handleStackSelect,
    onCardClick: handleActiveCardTrigger,
    favoriteAccountId: profile?.primary_account_id,
    onToggleFavorite: handleToggleFavorite,
    onAddAccount: () => openModal('account'),
    creditFaces,
    showArrows,
    born,
  };

  const isStackOnly = layoutMode === 'stack';
  // Cuentas always names its active card (any arrival may pair with it); Inicio
  // names only the tapped card, the one returning from Cuentas/Settings, or
  // the focused favorite card when navigating directly to /settings.
  const sharedId = !isHydrated
    ? null
    : isStackOnly
      ? pathname === '/accounts'
        ? activeAccount.id
        : null
      : pathname === '/dashboard'
        ? (openingAccountId ?? focusedAccountId)
        : null;
  const desktopSharedId = isDesktop ? sharedId : null;
  const mobileSharedId = isDesktop ? null : sharedId;

  return (
    <>
      <section
        aria-label={t('yourCards')}
        data-tour={isStackOnly ? 'accounts-stage' : undefined}
      style={{
        backgroundColor: hexToWash(
          activeColor ?? '',
          isStackOnly ? getCardWashAlpha(isDark) : getCardWashAlpha(isDark) * 0.72,
        ),
      }}
      className={
        isStackOnly
          ? '-mx-5 md:-mx-6 lg:mx-0 overflow-hidden rounded-none lg:rounded-panel px-5 pt-7 pb-5 md:px-6 md:py-5 flex flex-col gap-3 md:gap-4 transition-colors duration-250'
          : '-mx-5 md:-mx-6 lg:mx-0 overflow-hidden rounded-none lg:rounded-panel border-y border-line lg:border px-5 py-4 md:px-0 md:py-5 flex flex-col gap-3 md:gap-4 transition-colors duration-250'
      }
    >
      <div
        className={
          isStackOnly
            ? 'flex flex-wrap items-center justify-between gap-3'
            : 'flex flex-wrap items-center justify-between gap-3 md:px-6'
        }
      >
        <h2 className="title text-ink">{title ?? t('yourCards')}</h2>

        <div className="flex items-center gap-2">
          {isStackOnly && activeAccount ? (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<FileSpreadsheet size={15} strokeWidth={2} />}
              onClick={() => router.push(`/accounts/import?accountId=${activeAccount.id}`)}
            >
              {t('importStatement')}
            </Button>
          ) : null}

          <Button
            size="sm"
            variant={quietAddAction ? 'ghost' : 'secondary'}
            leftIcon={<Plus size={15} strokeWidth={2} />}
            aria-label={t('designNew')}
            onClick={() => openModal('account')}
          >
            {t('new')}
          </Button>

          {!isStackOnly && showArrows ? (
            <div className="hidden md:flex items-center gap-1.5">
              <IconButton
                size="sm"
                variant="surface"
                aria-label={t('previous')}
                disabled={safeIndex === 0}
                onClick={() => stepActive(-1)}
              >
                <ChevronLeft size={16} strokeWidth={2} />
              </IconButton>
              <IconButton
                size="sm"
                variant="surface"
                aria-label={t('next')}
                disabled={safeIndex === sortedAccounts.length - 1}
                onClick={() => stepActive(1)}
              >
                <ChevronRight size={16} strokeWidth={2} />
              </IconButton>
            </div>
          ) : null}
        </div>
      </div>

      {!isStackOnly ? (
        <>
          <div
            ref={scrollRef}
            className="relative hidden md:flex items-stretch gap-4 w-full overflow-x-auto y2-rail-hidden scroll-px-6 pt-2 pb-8 -mb-6 px-6"
          >
            {sortedAccounts.map((acc, index) => {
              const isSelected = index === safeIndex;
              const card = (
                <YCard
                  name={acc.name}
                  balance={acc.current_balance}
                  creditLimit={acc.credit_limit}
                  creditFace={creditFaces.get(acc.id) ?? null}
                  currency={acc.currency}
                  accountType={acc.type}
                  bankName={acc.institution?.name}
                  bankLogoUrl={acc.institution?.logo_url}
                  last4={acc.last_4_digits}
                  color={acc.color || acc.institution?.brand_color_primary}
                  {...getAccountCardStyle(acc)}
                  shape={mapDbPatternToCardShape(
                    acc.custom_pattern || acc.institution?.card_pattern,
                  )}
                  active={isSelected}
                  isFavorite={profile?.primary_account_id === acc.id}
                  onToggleFavorite={() => handleToggleFavorite(acc.id)}
                  onClick={() => {
                    if (isSelected) {
                      handleActiveCardTrigger(acc);
                    } else {
                      selectIndex(index);
                    }
                  }}
                />
              );
              return (
                <div key={acc.id} className="w-85 shrink-0">
                  <SharedCard
                    accountId={desktopSharedId === acc.id ? acc.id : null}
                  >
                    {born?.accountId === acc.id ? (
                      <LiquidCard awake fillOnMount material={born.material}>
                        {card}
                      </LiquidCard>
                    ) : (
                      card
                    )}
                  </SharedCard>
                </div>
              );
            })}
          </div>

          <div className="md:hidden -mx-5">
            <CardStack {...sharedStackProps} sharedAccountId={mobileSharedId} />
          </div>
        </>
      ) : (
        <div
          className={
            sideContent
              ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-stretch'
              : 'w-full'
          }
        >
          <div className={sideContent ? 'lg:col-span-7' : 'w-full'}>
            <div className="-mx-5 md:mx-0">
              <CardStack
                {...sharedStackProps}
                cardWidth={isDesktop ? 310 : 290}
                sharedAccountId={sharedId}
              />
            </div>
          </div>

          {sideContent ? (
            <div className="hidden lg:flex lg:col-span-5 lg:flex-col lg:border-l lg:border-line lg:pl-8">
              {sideContent}
            </div>
          ) : null}
        </div>
      )}

      {showFooterSummary ? (
        <div className="w-full md:px-6">
          <div className="border-t border-line pt-3">
            {barModel.isCreditCard ? (
              <div className="min-h-10 md:min-h-8 flex items-center justify-between gap-4 small">
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="text-ink-2">Usado</span>
                  <span className="font-semibold text-ink tabular-nums">
                    {formatMoney(barModel.creditUsed, {
                      currency: activeAccount.currency,
                    })}
                  </span>
                  <span className="text-ink-2 tabular-nums">
                    · Límite{' '}
                    {formatMoney(barModel.creditLimit, {
                      currency: activeAccount.currency,
                    })}
                  </span>
                  {barModel.cutoffDay ? (
                    <span className="hidden md:inline text-ink-2">
                      · Corta el {barModel.cutoffDay}
                    </span>
                  ) : null}
                  {activeAccount.include_in_net_worth === false ? (
                    <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2">
                      {tAccounts('outsideCapital')}
                    </span>
                  ) : null}
                </div>

                <div className="shrink-0 flex items-center gap-2.5">
                  <div
                    role="meter"
                    aria-label={tAccounts(`bar.${barModel.labelKey}`)}
                    aria-valuenow={barModel.percent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="w-20 sm:w-28 h-2 overflow-hidden rounded-chip y2-track"
                  >
                    <div
                      className={`h-full transition-all duration-250 ${CREDIT_BAR_CLASSES[barModel.creditTone]}`}
                      style={{ width: `${barModel.percent}%` }}
                    />
                  </div>

                  <span
                    className={`tabular-nums font-semibold ${CREDIT_TEXT_CLASSES[barModel.creditTone]}`}
                  >
                    {barModel.percent}%
                  </span>
                </div>
              </div>
            ) : (
              <div className="min-h-10 md:min-h-8 flex items-center justify-between gap-4 small">
                <div className="min-w-0 flex flex-wrap items-center gap-2">
                  <span className="text-ink-2">{tAccounts(`bar.${barModel.labelKey}`)}</span>
                  {activeAccount.include_in_net_worth === false ? (
                    <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 nav text-ink-2">
                      {tAccounts('outsideCapital')}
                    </span>
                  ) : null}
                </div>

                <div className="shrink-0">
                  {barModel.monthSpend > 0 ? (
                    <span className="tabular-nums text-ink">
                      −{' '}
                      {formatMoney(barModel.monthSpend, {
                        currency: activeAccount.currency,
                      })}{' '}
                      <span className="text-ink-2">
                        · {tAccounts('bar.movesCount', { count: barModel.monthCount })}
                      </span>
                    </span>
                  ) : (
                    <span className="text-ink-2">{tAccounts('bar.noSpend')}</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
      </section>
      {sideContent ? <div className="lg:hidden">{sideContent}</div> : null}
    </>
  );
}
