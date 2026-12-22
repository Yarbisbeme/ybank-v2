'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from '@teispace/next-themes';
import { useLocale, useTranslations } from 'next-intl';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { CreditCard, Plus, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SmoothHeight } from './SmoothHeight';
import { AccountImportSheet } from './AccountImportSheet';
import type { Account } from '@/types';
import {
  useAccounts,
  useProfile,
  useUpdateProfile,
} from '@/hooks/useCatalogs';
import { useAccountMonthMetrics, useCashLastSpend, useCreditCardSummaries } from '@/hooks/useMetrics';
import { visibleCards } from '@/lib/credit-card';
import { useMediaQuery, LG_UP, MD_UP } from '@/hooks/useMediaQuery';
import { useModalStore } from '@/store/useModalStore';
import { ARCHIVE_DRAIN_DELAY_MS, useCardContinuityStore } from '@/store/useCardContinuityStore';
import { useCardInFocusStore } from '@/store/useCardInFocusStore';
import { Button, IconButton, Skeleton, formatMoney } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import {
  CardStack,
  cardStackStageHeight,
  getCardWashAlpha,
  hexToWash,
} from '@/components/organisms';
import { stagePendingImportFile } from '@/features/statements/browser/pending-import-file';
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
  /**
   * Inicio ('responsive'): what you have (the total). On desktop it sits left of the cards in one
   * block tinted by the card in focus; below it, above the tinted band of cards.
   */
  lead?: React.ReactNode;
  /** Inicio ('responsive'): shown between `lead` and the band (phones place credit there). */
  between?: React.ReactNode;
}

/** Tinted wash accounts showcase matching YBank 2.0 desktop rail and mobile/stack CardStack. */
/**
 * A stage action as an icon (saves room over the stack). Its name is its aria-label, and the
 * same text shows as a tooltip on hover or keyboard focus.
 */
function StageIconAction({
  label,
  testId,
  onClick,
  children,
}: {
  label: string;
  testId: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <span className="group relative inline-flex">
      <IconButton variant="surface" size="sm" aria-label={label} data-testid={testId} onClick={onClick}>
        {children}
      </IconButton>
      <span
        aria-hidden
        data-testid={`${testId}-tooltip`}
        className="pointer-events-none absolute right-0 top-[calc(100%+6px)] z-20 hidden whitespace-nowrap rounded-chip bg-ink px-2 py-1 small text-canvas group-hover:block group-focus-within:block"
      >
        {label}
      </span>
    </span>
  );
}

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
  lead,
  between,
}: AccountCarouselProps = {}) {
  const pathname = usePathname();
  const router = useRouter();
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
  const isLarge = useMediaQuery(LG_UP);
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const [importOpen, setImportOpen] = useState(false);
  const t = useTranslations('cards');
  const locale = useLocale() as Locale;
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

  // Reconciled with the URL once it is committed, never during render. The URL
  // arrives through a router transition: a render-phase update made while
  // rendering it leaked into the next swipe's urgent render, which still saw the
  // old URL and took it for an outside navigation, pulling the stack back to a
  // card already left. A layout effect still runs before paint, so an outside
  // navigation never shows the stale card.
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from the router's committed URL, see above
    setSelection((prev) => syncCarouselSelectionFromProp(prev, activeAccountId));
  }, [activeAccountId]);

  // The account just created comes to the front and fills with its colour. Only while this
  // carousel is on screen: one created before it was mounted is shown like any other.
  const newborn = useCardContinuityStore((s) => s.born);
  const [bornBefore] = useState(() => useCardContinuityStore.getState().born);
  const born = newborn === bornBefore ? null : newborn;
  const [welcomedId, setWelcomedId] = useState<string | null>(null);

  // The account just archived keeps its card here; once the sheet is gone it empties (audit M12).
  const archiving = useCardContinuityStore((s) => s.archiving);
  const [drainingId, setDrainingId] = useState<string | null>(null);
  if (drainingId && archiving?.accountId !== drainingId) setDrainingId(null);
  useEffect(() => {
    if (!archiving) return;
    const id = archiving.accountId;
    const timer = setTimeout(() => setDrainingId(id), ARCHIVE_DRAIN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [archiving]);
  const draining =
    archiving && drainingId === archiving.accountId
      ? { accountId: drainingId, material: archiving.material }
      : null;

  const primaryAccountId = profile?.primary_account_id;

  // A dual-currency card is shown once: its dollar side lives inside the primary.
  const sortedAccounts = useMemo(
    () => sortAccountsByPrimary(visibleCards(accounts), primaryAccountId),
    [accounts, primaryAccountId],
  );
  const { summaries, faces: creditFaces } = useCreditCardSummaries(sortedAccounts);
  // Cash has no card number: its foot says when you last spent from it (critique point 5).
  const lastSpend = useCashLastSpend(sortedAccounts);
  const footnotes = new Map(
    [...lastSpend].map(([id, date]) => [id, t('lastSpend', { date: shortDate(date, locale) })] as const),
  );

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

  // A new movement leaves the card at the front; leaving the screen forgets it, so elsewhere the
  // form falls back to the main account.
  const setCardInFocus = useCardInFocusStore((s) => s.setAccountId);
  useEffect(() => {
    setCardInFocus(activeAccountIdInHand);
  }, [activeAccountIdInHand, setCardInFocus]);
  useEffect(() => () => setCardInFocus(null), [setCardInFocus]);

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

  // Cuentas follows it in the URL.
  const showNewborn = useEffectEvent((accountId: string) => {
    const index = sortedAccounts.findIndex((acc) => acc.id === accountId);
    if (index < 0) return;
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

  const handleActiveCardTrigger = (acc: Account) => {
    if (onActiveCardClick) {
      onActiveCardClick(acc);
      return;
    }
    // Marked before navigating so this card is named when Inicio is snapshotted.
    markOpening(acc.id);
    router.push(`/accounts?accountId=${acc.id}`);
  };

  const handleToggleFavorite = (accountId: string) => {
    const nextPrimaryId =
      profile?.primary_account_id === accountId ? null : accountId;
    updateProfileMutation.mutate({ primary_account_id: nextPrimaryId });
  };

  const isStackOnly = layoutMode === 'stack';
  // Inicio keeps the total on screen while the cards load, and when there are none yet.
  const homeShell = (cards: React.ReactNode) => (
    <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-10">
      {lead ? <div className="lg:pr-10">{lead}</div> : null}
      {between}
      <div className="py-4 lg:py-0">{cards}</div>
    </div>
  );

  if (isLoadingAccounts || isLoadingProfile) {
    if (!isStackOnly) {
      return homeShell(<Skeleton variant="card" label={t('loading')} />);
    }
    // Cuentas: the same block that comes next, measure by measure and in the card's colour when it is
    // known, so Movimientos below never moves under the finger while the cards load.
    const coming = accounts.find((acc) => acc.id === activeAccountId);
    const comingColor = coming?.color || coming?.institution?.brand_color_primary;
    const cardWidth = isDesktop ? 310 : 290;
    return (
      <>
        <section
          data-testid="accounts-stage-loading"
          style={{ backgroundColor: hexToWash(comingColor ?? '', getCardWashAlpha(isDark)) }}
          className="-mx-5 md:-mx-6 lg:mx-0 overflow-hidden rounded-none lg:rounded-panel px-5 pt-7 pb-5 md:px-6 md:py-5"
        >
          <div className={sideContent ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-stretch' : 'w-full'}>
            <div className={cn('flex flex-col gap-3 md:gap-4 lg:gap-5', sideContent ? 'lg:col-span-7' : 'w-full')}>
              <h2 className="title flex min-h-8 items-center text-ink">{title ?? t('yourCards')}</h2>
              <div className="y2-stack w-full">
                <div className="pt-2.5" style={{ height: `${cardStackStageHeight(cardWidth)}px` }}>
                  <div className="mx-auto" style={{ width: `${cardWidth}px` }}>
                    <Skeleton variant="card" label={t('loading')} />
                  </div>
                </div>
                {accounts.length === 1 ? null : <div className="foot h-9" />}
              </div>
            </div>
            {sideContent ? (
              <div className="hidden lg:flex lg:col-span-5 lg:flex-col lg:border-l lg:border-line lg:pl-8">
                {sideContent}
              </div>
            ) : null}
          </div>
        </section>
        {sideContent ? <div className="lg:hidden">{sideContent}</div> : null}
      </>
    );
  }

  if (!activeAccount) {
    const empty = (
      <div className="rounded-panel border border-line bg-surface p-4">
        <EmptyState
          icon={<CreditCard size={24} strokeWidth={2} />}
          title={t('emptyRegisteredTitle')}
          description={t('emptyRegisteredBody')}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="primary"
                leftIcon={<Plus size={16} strokeWidth={2} />}
                onClick={() => openModal('account')}
              >
                {t('design')}
              </Button>
              {/* With no card there is no statement to import: only the spreadsheet way in. */}
              <Button
                variant="ghost"
                leftIcon={<Upload size={16} strokeWidth={2} />}
                data-testid="accounts-import-sheet-empty"
                onClick={() => router.push('/accounts/import-accounts')}
              >
                {t('importChoices.sheet')}
              </Button>
            </div>
          }
        />
      </div>
    );
    return isStackOnly ? empty : homeShell(empty);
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
    footnotes,
    showArrows,
    born,
    draining,
  };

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
  const addButton = (
    <Button
      size="sm"
      variant={quietAddAction ? 'ghost' : 'secondary'}
      leftIcon={<Plus size={15} strokeWidth={2} />}
      aria-label={t('designNew')}
      onClick={() => openModal('account')}
    >
      {t('new')}
    </Button>
  );

  if (!isStackOnly) {
    // Inicio. Desktop: one block tinted by the card in focus, the total left and the stack right.
    // Phone and tablet: the total sits flat above a full-bleed tinted band of cards. The tint is a
    // variable so both shapes share it; only a change of card animates it, never its arrival.
    const wash = hexToWash(activeColor ?? '', getCardWashAlpha(isDark) * 0.72);
    return (
      <div
        data-home-wallet
        style={{ '--wallet-wash': wash } as React.CSSProperties}
        className="flex flex-col lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10 lg:overflow-hidden lg:rounded-panel lg:bg-(--wallet-wash) lg:px-8 lg:py-7 transition-colors duration-250"
      >
        {lead ? (
          <div data-testid="home-wallet-lead" className="lg:flex lg:flex-col lg:justify-center lg:border-r lg:border-line-strong lg:pr-10">
            {lead}
          </div>
        ) : null}
        {between}
        {/* Not a region of its own: the stack inside is the "Tus tarjetas" region. The tour's
            "Tus tarjetas" stop frames this block (accounts-stage, like the Cuentas section). */}
        {/* Phones show the cards alone (owner, 2026-12-19): no "Tus tarjetas" title, no "Nueva"
            and no favourite star on the card. Cuentas has its own tab now, and Nueva and the
            favourite live there; tablet and desktop keep the title row. */}
        <div
          data-home-cards
          data-tour="accounts-stage"
          data-testid="home-cards"
          className="-mx-5 md:-mx-6 lg:mx-0 bg-(--wallet-wash) lg:bg-transparent border-y border-line lg:border-0 px-5 md:px-6 lg:px-0 py-4 md:py-5 lg:py-0 flex flex-col gap-3 md:gap-4 transition-colors duration-250"
        >
          <div data-testid="home-cards-header" className="hidden md:flex flex-wrap items-center justify-between gap-3">
            <h2 className="title text-ink">{title ?? t('yourCards')}</h2>
            <div className="flex items-center gap-2">{addButton}</div>
          </div>
          <div className="-mx-5 md:-mx-6 lg:mx-0 lg:-mr-8">
            <CardStack
              {...sharedStackProps}
              cardWidth={isLarge ? 280 : 290}
              sharedAccountId={sharedId}
              favoriteFromMd
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <section
        aria-label={t('yourCards')}
        data-tour="accounts-stage"
        style={{ backgroundColor: hexToWash(activeColor ?? '', getCardWashAlpha(isDark)) }}
        className="-mx-5 md:-mx-6 lg:mx-0 overflow-hidden rounded-none lg:rounded-panel px-5 pt-7 pb-5 md:px-6 md:py-5 flex flex-col gap-3 md:gap-4 transition-colors duration-250"
      >
      <div
        className={
          sideContent
            ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-stretch'
            : 'w-full'
        }
      >
        {/* Title and actions sit over the stack, so the panel beside it starts at the top. */}
        <div className={cn('flex flex-col gap-3 md:gap-4 lg:gap-5', sideContent ? 'lg:col-span-7' : 'w-full')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="title text-ink">{title ?? t('yourCards')}</h2>

            <div className="flex items-center gap-2">
              {activeAccount ? (
                <>
                  <input
                    ref={importFileInputRef}
                    data-testid="accounts-import-file-input"
                    type="file"
                    accept=".pdf,.xlsx,.xls,.csv"
                    aria-hidden="true"
                    tabIndex={-1}
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.currentTarget.value = '';
                      if (file && activeAccount) {
                        stagePendingImportFile(activeAccount.id, file);
                        router.push(`/accounts/import?accountId=${activeAccount.id}`);
                      }
                    }}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Upload size={16} strokeWidth={2} aria-hidden />}
                    data-testid="accounts-import"
                    onClick={() => setImportOpen(true)}
                  >
                    {t('importChoices.open')}
                  </Button>
                  <AccountImportSheet
                    open={importOpen}
                    onClose={() => setImportOpen(false)}
                    accountName={activeAccount.name}
                    onImportStatement={() => importFileInputRef.current?.click()}
                    onImportSheet={() => router.push('/accounts/import-accounts')}
                  />
                </>
              ) : null}
              <StageIconAction
                label={t('newCard')}
                testId="accounts-new"
                onClick={() => openModal('account')}
              >
                <Plus size={16} strokeWidth={2} aria-hidden />
              </StageIconAction>
            </div>
          </div>

          <div className="-mx-5 md:mx-0 lg:flex-1">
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

      {showFooterSummary ? (
        <div className="w-full md:px-6">
          <div className="border-t border-line pt-3">
            {barModel.isCreditCard ? (
              <div className="min-h-10 md:min-h-8 flex items-center justify-between gap-4 small">
                <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="text-ink-2">{t('footer.used')}</span>
                  <span className="font-semibold text-ink tabular-nums">
                    {formatMoney(barModel.creditUsed, {
                      currency: activeAccount.currency,
                    })}
                  </span>
                  <span className="text-ink-2 tabular-nums">
                    · {t('footer.limit')}{' '}
                    {formatMoney(barModel.creditLimit, {
                      currency: activeAccount.currency,
                    })}
                  </span>
                  {barModel.cutoffDay ? (
                    <span className="hidden md:inline text-ink-2">
                      · {t('footer.cutoff', { day: barModel.cutoffDay })}
                    </span>
                  ) : null}
                  {activeAccount.include_in_net_worth === false ? (
                    <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 caption text-ink-2">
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
                    <span className="rounded-chip border border-line bg-surface-sunk px-2 py-0.5 caption text-ink-2">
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
      {sideContent ? (
        // Mobile: the panel takes its content's height; switching account animates the change.
        <SmoothHeight changeKey={activeAccount?.id ?? null} className="lg:hidden">
          {sideContent}
        </SmoothHeight>
      ) : null}
    </>
  );
}
