'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { transactionKeys } from '@/lib/transaction-keys';
import { useTheme } from '@teispace/next-themes';
import { useLocale, useTranslations } from 'next-intl';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { Menu, Moon, Plus, Search, Sun } from 'lucide-react';
import type { Account, Category, Tag, Transaction, TransactionFormData } from '@/types';
import { signOut } from '@/lib/actions/auth';
import { useAccounts, useCategories, useGlobalSearch, useTags } from '@/hooks/useCatalogs';
import { useFilterStore } from '@/store/useFilterStore';
import { useReviewCount } from '@/hooks/useReviewCount';
import { useModalStore } from '@/store/useModalStore';
import { Button, IconButton, YMark } from '@/components/atoms';
import {
  AppTour,
  CommandPalette,
  BottomNav,
  MobileNavDrawer,
  Sidebar,
  type SidebarUser,
} from '@/components/organisms';
import { NavCount } from '@/components/organisms/NavCount';
import { reviewBadges } from '@/components/organisms/nav-items';
import { DataVersionSync } from '@/components/providers/DataVersionSync';
import InboxSheet from '@/components/Transactions/InboxSheet';
import { UnlockAnnouncer } from '@/components/accounts/UnlockAnnouncer';
import { InboxTriggerButton } from '@/components/Transactions/InboxTriggerButton';
import { PageTransition } from './PageTransition';

export interface DashboardShellProps {
  user: SidebarUser;
  initialData: {
    accounts: Account[];
    transactions: Transaction[];
    categories: Category[];
    tags: Tag[];
  };
  children: React.ReactNode;
}

const emptySubscribe = () => () => { };

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Responsive application shell for desktop, tablet (<lg), and mobile (<md). */
export function DashboardShell({
  user,
  initialData,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isSettings = pathname === '/settings';
  const isAccounts = pathname === '/accounts';
  const isHome = pathname === '/dashboard';
  const showTopHeader = isHome || isAccounts;
  // The greeting names the home screen; on Cuentas the page carries its own h1.
  const Greeting = isHome ? 'h1' : 'p';
  const queryClient = useQueryClient();
  const openModal = useModalStore((state) => state.openModal);
  const t = useTranslations();
  const locale = useLocale();
  const setFilter = useFilterStore((state) => state.setFilter);
  const clearFilters = useFilterStore((state) => state.clearFilters);
  // Bank emails and scheduled dates waiting for the person: counted on Inicio, where the Buzón opens.
  const reviewCount = useReviewCount();
  const navBadges = reviewBadges(reviewCount);
  const { theme, setTheme } = useTheme();

  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [playWelcome, setPlayWelcome] = useState(true);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const { data: liveAccounts } = useAccounts();
  const { data: liveCategories } = useCategories();
  const { data: liveTags } = useTags();
  const { data: searchData, isFetching: isSearchingRemote } =
    useGlobalSearch(debouncedQuery);

  const accounts = liveAccounts ?? initialData.accounts;
  const categories = liveCategories ?? initialData.categories;
  const tags = liveTags ?? initialData.tags;

  useEffect(() => {
    const timer = setTimeout(() => {
      setPlayWelcome(false);
    }, 950);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsSearchOpen(true);
      }
    };

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const mergedTransactions = useMemo(() => {
    const query = normalizeText(searchQuery.trim());
    if (!query) {
      return [];
    }

    const isOnlineSearch =
      typeof navigator !== 'undefined' &&
      navigator.onLine &&
      debouncedQuery.trim().length > 2 &&
      Boolean(searchData?.transactions);

    if (isOnlineSearch && searchData?.transactions) {
      return searchData.transactions as Transaction[];
    }

    const cachedQueries = queryClient.getQueriesData<{
      transactions?: Transaction[];
    }>({ queryKey: transactionKeys.all });

    const byId = new Map<string, Transaction>();
    for (const tx of initialData.transactions) {
      byId.set(tx.id, tx);
    }
    for (const [, cached] of cachedQueries) {
      if (cached?.transactions) {
        for (const tx of cached.transactions) {
          byId.set(tx.id, tx);
        }
      }
    }

    return Array.from(byId.values());
  }, [searchQuery, debouncedQuery, searchData, queryClient, initialData.transactions]);

  const handleSignOut = async () => {
    queryClient.clear();
    await signOut();
  };

  const handleToggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const firstName = user.name.trim().split(/\s+/)[0] || user.name;
  const userInitials =
    user.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('') || 'YB';

  // Only the first letter goes up: CSS capitalize would also give "De Diciembre".
  const todayWords = new Date().toLocaleDateString(INTL_LOCALE[locale], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const todayLabel = todayWords.charAt(0).toLocaleUpperCase(INTL_LOCALE[locale]) + todayWords.slice(1);

  // Tablet has neither the sidebar nor the bottom bar. Every screen puts this one menu
  // button at the same spot: 20 px from the top, 24 px in, centred in a 40 px row.
  const tabletMenuButton = (
    <IconButton
      variant="surface"
      size="md"
      aria-label={t('nav.openMenu')}
      onClick={() => setIsDrawerOpen(true)}
      className="relative"
    >
      <Menu size={20} strokeWidth={2} />
      <NavCount count={reviewCount} className="absolute -top-1.5 -right-1.5" />
    </IconButton>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-canvas text-ink font-sans">
      <a
        href="#main-content"
        className="label sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-(--z-toast) focus:rounded-control focus:bg-ink focus:px-4 focus:py-2 focus:text-canvas"
      >
        {t('common.skipToContent')}
      </a>
      <div className="hidden lg:flex h-full">
        <Sidebar
          user={user}
          theme={isHydrated ? theme : undefined}
          onToggleTheme={isHydrated ? handleToggleTheme : undefined}
          onNewTransaction={() => openModal('transaction')}
          onSignOut={handleSignOut}
          badges={navBadges}
        />
      </div>

      <div className="flex flex-1 min-w-0 flex-col h-full">
            <main
              id="main-content"
              tabIndex={-1}
              className={
                isSettings
                  ? // Phones: the page rests on the profile card or on the sections (PreferencesSection).
                    // The bottom padding keeps the floating bar out of the snap area, so the end of a
                    // section can still be scrolled above the bar instead of snapping back under it.
                    'focus:outline-none flex-1 overflow-y-auto overflow-x-hidden px-0 pt-[env(safe-area-inset-top)] pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-12 flex flex-col max-md:snap-y max-md:snap-proximity max-md:scroll-pt-[env(safe-area-inset-top)] max-md:scroll-pb-[calc(5rem+env(safe-area-inset-bottom))]'
                  : isAccounts
                    ? 'focus:outline-none flex-1 overflow-y-auto overflow-x-hidden px-5 md:px-6 lg:px-10 pt-[env(safe-area-inset-top)] md:pt-5 lg:pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-12 flex flex-col'
                    : 'focus:outline-none flex-1 overflow-y-auto overflow-x-hidden px-5 md:px-6 lg:px-10 pt-[calc(0.75rem+env(safe-area-inset-top))] md:pt-5 lg:pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-12 flex flex-col'
              }
            >
              <div className="relative flex flex-1 flex-col w-full">
              {!showTopHeader ? (
                <div
                  className={
                    isSettings
                      ? 'hidden md:flex lg:hidden absolute top-5 left-6 z-sticky h-10 items-center'
                      : 'hidden md:flex lg:hidden mx-auto mb-3 w-full max-w-6xl h-10 items-center'
                  }
                >
                  {tabletMenuButton}
                </div>
              ) : (
              <header
                className={`y2-vt-header mx-auto mb-2 md:mb-7 ${
                  isAccounts ? 'hidden md:flex' : 'flex'
                } w-full max-w-6xl flex-nowrap items-center justify-between gap-3 md:gap-4`}
              >
                <div className="flex items-center gap-2.5 md:gap-3 min-w-0">
                  <span className="hidden md:inline-flex lg:hidden">{tabletMenuButton}</span>

                  <Link
                    href="/settings"
                    aria-label={t('header.profileLink')}
                    className="hidden md:flex lg:hidden h-10 w-10 shrink-0 items-center justify-center rounded-control bg-ink text-canvas label focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                  >
                    {userInitials}
                  </Link>

                  <span
                    aria-hidden="true"
                    className="md:hidden flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-action text-action-ink dark:bg-canvas dark:text-action dark:border dark:border-line-strong"
                  >
                    <YMark
                      size={22}
                      tone="current"
                      animation={playWelcome ? 'brote' : 'none'}
                    />
                  </span>

                    <div className="flex flex-col min-w-0">
                      <Greeting className="title-s sm:title lg:title-l text-ink truncate" data-testid="header-greeting" data-name={firstName}>
                        {t('header.greeting', { name: firstName })}
                      </Greeting>
                      <p className="hidden md:block small text-ink-2 truncate" data-testid="header-date">
                        {todayLabel}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 md:gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsSearchOpen(true)}
                      className="hidden sm:flex h-10 w-64 lg:w-72 items-center gap-2 rounded-control border border-line bg-surface px-3 small text-ink-2 hover:border-line-strong hover:text-ink transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                    >
                      <Search size={16} strokeWidth={2} className="shrink-0" />
                      <span className="truncate">{t('header.search')}</span>
                      <kbd className="ml-auto rounded-chip border border-line bg-canvas px-1.5 py-0.5 nav font-mono text-ink-2">
                        ⌘K
                      </kbd>
                    </button>

                      <IconButton
                        variant="surface"
                        size="md"
                        aria-label={t('header.searchLabel')}
                        onClick={() => setIsSearchOpen(true)}
                        className="sm:hidden"
                      >
                <Search size={18} strokeWidth={2} />
              </IconButton>

              {isHydrated ? (
                      <IconButton
                        variant="surface"
                        size="md"
                        aria-label={
                          theme === 'dark'
                            ? t('header.themeToLight')
                            : t('header.themeToDark')
                        }
                        onClick={handleToggleTheme}
                        className="hidden md:inline-flex"
                      >
                        {theme === 'dark' ? (
                          <Sun size={18} strokeWidth={2} />
                        ) : (
                          <Moon size={18} strokeWidth={2} />
                        )}
                      </IconButton>
                    ) : null}

                    {/* The Buzón lives on Inicio only (owner 2026-12-14): the other screens
                        stay quiet, and Inicio already says what waits. */}
                    {isHome ? <InboxTriggerButton /> : null}

                    {/* Tablet has neither the sidebar nor the bottom bar: Inicio's one blue
                        action sits here. Its name keeps the visible word first. */}
                    {isHome ? (
                      <Button
                        variant="primary"
                        size="md"
                        leftIcon={<Plus size={16} strokeWidth={2.2} />}
                        aria-label={t('actions.newMovement')}
                        data-testid="header-register"
                        onClick={() => openModal('transaction')}
                        className="hidden md:inline-flex lg:hidden"
                      >
                        {t('actions.register')}
                      </Button>
                    ) : null}

                    <Link
                      href="/settings"
                      className="hidden lg:flex h-10 items-center gap-2.5 rounded-control px-1.5 hover:bg-surface-sunk transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                    >
                      {user.avatarUrl ? (
                        <Image
                          src={user.avatarUrl}
                          alt={user.name}
                          width={40}
                          height={40}
                          unoptimized
                          className="h-10 w-10 shrink-0 rounded-control object-cover border border-line"
                        />
                      ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-ink text-canvas title-s"
                  >
                    {userInitials}
                  </span>
                      )}
              <div className="flex flex-col text-left min-w-0 max-w-36">
                <span className="small font-semibold text-ink truncate">
                  {user.name}
                </span>
                {user.email ? (
                  <span className="caption text-ink-2 truncate">{user.email}</span>
                ) : null}
              </div>
            </Link>
          </div>
        </header>
              )}

          <PageTransition>
          <div className={isSettings ? 'w-full flex-1 flex flex-col' : 'mx-auto w-full max-w-6xl flex-1 flex flex-col'}>
            {children}
          </div>
          </PageTransition>
          </div>
        </main>
      </div>

      <BottomNav onNewTransaction={() => openModal('transaction')} badges={navBadges} />

      <MobileNavDrawer
        open={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        onNewTransaction={() => openModal('transaction')}
        onNewAccount={() => openModal('account')}
        onSignOut={handleSignOut}
        user={user}
        theme={isHydrated ? theme : undefined}
        onToggleTheme={isHydrated ? handleToggleTheme : undefined}
        badges={navBadges}
      />

      <CommandPalette
        open={isSearchOpen}
        onClose={() => {
          setIsSearchOpen(false);
          setSearchQuery('');
          setDebouncedQuery('');
        }}
        query={searchQuery}
        onQueryChange={setSearchQuery}
        isLoading={isSearchingRemote && debouncedQuery.trim().length > 2}
        results={{
          accounts,
          transactions: mergedTransactions,
          categories,
          tags,
        }}
        onSelectAccount={(acc) => {
          setFilter('accountId', acc.id);
          router.push(`/accounts?accountId=${acc.id}`);
        }}
        onSelectTransaction={(tx) => {
          openModal('transaction', {
            transactionId: tx.id,
            accountId: tx.account_id,
            // A search result row carries the fields the form reads (see TransactionModalWrapper).
            initialData: tx as unknown as TransactionFormData,
          });
        }}
        // A pick in the search is a fresh view: only what it names, not what was set before.
        onSelectCategory={(cat) => {
          clearFilters();
          setFilter('categoryId', cat.id);
          router.push(`/transactions?categoryId=${cat.id}`);
        }}
        onSelectTag={(tag) => {
          clearFilters();
          setFilter('tagId', tag.id);
          router.push(`/transactions?tagId=${tag.id}`);
        }}
      />

      <AppTour />
      <InboxSheet />
      <DataVersionSync />
      <UnlockAnnouncer />
    </div>
  );
}
