'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useTheme } from '@teispace/next-themes';
import Link from 'next/link';
import { ChevronRight, FileSpreadsheet, Mail } from 'lucide-react';
import type { Account, CurrencyCode } from '@/types';
import { signOut } from '@/lib/actions/auth';
import {
  useAccounts,
  useProfile,
  useUpdateProfile,
  useUploadAvatar,
} from '@/hooks/useCatalogs';
import { useModalStore } from '@/store/useModalStore';
import { useYBankStore } from '@/store/useYBankStore';
import { useCurrencyPreference } from '@/hooks/useCurrencyPreference';
import { useLocalePreference } from '@/hooks/useLocalePreference';
import { useTranslations } from 'next-intl';
import { LOCALES, type Locale } from '@/shared/i18n/locales';
import { LICENSE_LABEL, SOURCE_CODE_URL } from '@/shared/config/app';
import { cn } from '@/lib/utils';
import { settingsCurrencySummary, waitingForRate } from '@/lib/currency-totals';
import { Button, Money, Skeleton, TOUCH_AREA_Y, formatMoney } from '@/components/atoms';
import {
  Field,
  Segmented,
  Tabs,
  TextInput,
  type TabOption,
} from '@/components/molecules';
import {
  startAppTour,
  type AppearancePreviewMode,
} from '@/components/organisms';
import { AppearanceTabPanel } from './AppearanceTabPanel';
import { SettingsHero } from './SettingsHero';
import {
  SWIPE_AXIS_RATIO,
  SWIPE_EDGE_PX,
  SWIPE_FOLLOW_SLOP_PX,
  SWIPE_SETTLE_MS,
  startsInSidewaysControl,
  swipeFollow,
  swipeTarget,
} from './swipe-tabs';
import { IdeasTabPanel } from './ideas/IdeasTabPanel';
import { WorkshopTabPanel } from './ideas/WorkshopTabPanel';
import { useIsIdeasAdmin, useMyIdeas, useWorkshopIdeas } from '@/hooks/useSuggestions';
import { unreadTotal } from '@/features/suggestions/core/ideas';

type SettingsTabId = 'currency' | 'appearance' | 'profile' | 'ideas' | 'taller';

/**
 * Tabs that moved out of Ajustes (plan step 7): each now lives where its result shows. Old links
 * (the guide's "Muéstrame", a workshop idea's destination, a bookmark) land on the new place.
 */
export const MOVED_SETTINGS_TABS: Record<string, string> = {
  emails: '/transactions/emails',
  import: '/accounts/import-accounts',
  goals: '/dashboard#savings-goal',
};

interface ProfileRecord {
  id?: string;
  email?: string | null;
  full_name?: string | null;
  phone?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  currency_preference?: CurrencyCode | null;
  theme_preference?: AppearancePreviewMode | null;
  primary_account_id?: string | null;
  monthly_savings_goal?: number | string | null;
  language?: string | null;
}

interface ProfileDraftState {
  fullName?: string;
  phone?: string;
  bio?: string;
}

const SETTINGS_TAB_IDS: SettingsTabId[] = ['currency', 'appearance', 'profile', 'ideas'];
/** Only the workshop's admin gets this tab; for anyone else "?tab=taller" opens Moneda. */
const ADMIN_TAB_IDS: SettingsTabId[] = ['taller'];

/** A tab's small counter, worded for screen readers by the caller. */
function TabCount({ count, label, testId }: { count: number; label: string; testId: string }) {
  return (
    <span
      data-testid={testId}
      className="min-w-[18px] rounded-chip bg-action px-1.5 text-center text-[12px] font-semibold leading-[18px] text-action-ink"
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Tabbed YBank 2.0 Settings studio replacing stacked cards with flush hero wash and live previews. */
export default function PreferencesSection() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme: activeNextTheme, setTheme } = useTheme();
  const openModal = useModalStore((state) => state.openModal);
  const { preferredRate, rateUnavailable, updateRateContext } = useYBankStore();
  // One main currency for the whole app (same as Inicio's switch), saved in the profile.
  const { currency: activeCurrency, setCurrency: setCurrencyPreference } = useCurrencyPreference();
  const t = useTranslations('settings');
  const tp = useTranslations('prefs');
  const th = useTranslations('home');
  const { locale, setLocale } = useLocalePreference();
  const { data: isIdeasAdmin = false } = useIsIdeasAdmin();
  const { data: myIdeas = [] } = useMyIdeas();
  const { data: workshopIdeas = [] } = useWorkshopIdeas(isIdeasAdmin);
  const unreadNotes = unreadTotal(myIdeas);
  const newCards = workshopIdeas.filter((idea) => idea.status === 'new').length;
  const visibleTabIds = isIdeasAdmin ? [...SETTINGS_TAB_IDS, ...ADMIN_TAB_IDS] : SETTINGS_TAB_IDS;
  const settingsTabs: TabOption<SettingsTabId>[] = visibleTabIds.map((id) => ({
    value: id,
    label: t(`tabs.${id}`),
    mobileLabel: id === 'ideas' ? t('tabs.ideasShort') : undefined,
    badge:
      id === 'ideas' && unreadNotes > 0 ? (
        <TabCount count={unreadNotes} label={t('tabs.unreadBadge', { count: unreadNotes })} testId="tab-ideas-count" />
      ) : id === 'taller' && newCards > 0 ? (
        <TabCount count={newCards} label={t('tabs.newBadge', { count: newCards })} testId="tab-taller-count" />
      ) : undefined,
  }));
  // Each language is named in itself, so it can be found whatever language is on screen.
  const languageOptions = LOCALES.map((value) => ({ value, label: t(`language.${value}`) }));

  const { data: rawProfile, isLoading: isLoadingProfile } = useProfile();
  const { data: accounts = [], isLoading: isLoadingAccounts } = useAccounts();
  const { mutate: updateProfile, isPending: isSaving } = useUpdateProfile();
  const { mutateAsync: uploadAvatar } = useUploadAvatar();

  const profileData = rawProfile as ProfileRecord | undefined;

  // ?tab= opens a tab directly (a workshop idea's destination); a tab that moved goes to its place.
  const searchParams = useSearchParams();
  const tabParam = searchParams.get('tab');
  const movedTo = tabParam ? MOVED_SETTINGS_TABS[tabParam] ?? null : null;
  useEffect(() => {
    if (movedTo) router.replace(movedTo);
  }, [movedTo, router]);
  const requestedTab = [...SETTINGS_TAB_IDS, ...ADMIN_TAB_IDS].find((id) => id === tabParam) ?? null;
  const [chosenTab, setActiveTab] = useState<SettingsTabId>(requestedTab ?? 'currency');
  const [lastRequestedTab, setLastRequestedTab] = useState(requestedTab);
  if (requestedTab !== lastRequestedTab) {
    setLastRequestedTab(requestedTab);
    if (requestedTab) setActiveTab(requestedTab);
  }
  const activeTab: SettingsTabId =
    ADMIN_TAB_IDS.includes(chosenTab) && !isIdeasAdmin ? 'currency' : chosenTab;

  // Phones: a sideways swipe over the sections moves to the next or previous one, in the order of
  // the tabs. Vertical scrolling, the tab rail and anything that scrolls or edits sideways keep
  // their own gestures, and so do touches at the screen's edges.
  const sectionsRef = useRef<HTMLDivElement>(null);
  const swipeStart = useRef<{ x: number; y: number; at: number; sideways: boolean } | null>(null);
  // The section a swipe brought in, and from which side, so only that arrival slides.
  const [swipeEnter, setSwipeEnter] = useState<{ tab: SettingsTabId; from: 'left' | 'right' } | null>(null);
  const enterFrom = swipeEnter?.tab === activeTab ? swipeEnter.from : undefined;
  const currentPanel = () => sectionsRef.current?.querySelector<HTMLElement>(':scope > [role="tabpanel"]') ?? null;
  /** Puts the section where the finger has it, or back in place (animated) for null. */
  const placePanel = (dx: number | null) => {
    const panel = currentPanel();
    if (!panel) return;
    if (dx === null) {
      panel.style.transition = `transform ${SWIPE_SETTLE_MS}ms var(--ease-standard)`;
      panel.style.transform = '';
      window.setTimeout(() => {
        panel.style.transition = '';
      }, SWIPE_SETTLE_MS);
      return;
    }
    panel.style.transition = 'none';
    panel.style.transform = `translateX(${dx}px)`;
  };
  const handleSwipeStart = (event: React.TouchEvent<HTMLDivElement>) => {
    swipeStart.current = null;
    if (event.touches.length !== 1) return;
    if (!window.matchMedia('(width < 48rem)').matches) return;
    const touch = event.touches[0];
    if (touch.clientX < SWIPE_EDGE_PX || touch.clientX > window.innerWidth - SWIPE_EDGE_PX) return;
    if (startsInSidewaysControl(event.target, event.currentTarget)) return;
    swipeStart.current = { x: touch.clientX, y: touch.clientY, at: event.timeStamp, sideways: false };
  };
  const handleSwipeMove = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    if (!start || event.touches.length !== 1) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const touch = event.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!start.sideways) {
      // Not sideways yet: a clearly vertical move is a scroll, and the section stays put.
      if (Math.abs(dx) < SWIPE_FOLLOW_SLOP_PX) return;
      if (Math.abs(dx) < Math.abs(dy) * SWIPE_AXIS_RATIO) return;
      start.sideways = true;
    }
    const index = visibleTabIds.indexOf(activeTab);
    const hasNeighbour = dx < 0 ? index < visibleTabIds.length - 1 : index > 0;
    placePanel(swipeFollow(dx, hasNeighbour));
  };
  const handleSwipeEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const next = swipeTarget(visibleTabIds, activeTab, dx, touch.clientY - start.y, event.timeStamp - start.at);
    if (next) {
      // The next section comes in from the side the finger went toward.
      setSwipeEnter({ tab: next, from: dx < 0 ? 'right' : 'left' });
      setActiveTab(next);
    } else if (start.sideways) {
      placePanel(null);
    }
  };
  const handleSwipeCancel = () => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start?.sideways) placePanel(null);
  };
  const chooseTab = (tab: SettingsTabId) => {
    // A tapped tab changes the section in place: only a swipe slides.
    setSwipeEnter(null);
    setActiveTab(tab);
  };
  const [isUploading, setIsUploading] = useState(false);
  const [draft, setDraft] = useState<ProfileDraftState>({});

  const baseFullName = profileData?.full_name || '';
  const basePhone = profileData?.phone || '';
  const baseBio = profileData?.bio || '';
  const savedGoal = Number(profileData?.monthly_savings_goal ?? 0);

  const currentFullName = draft.fullName ?? baseFullName;
  const currentPhone = draft.phone ?? basePhone;
  const currentBio = draft.bio ?? baseBio;


  const currentTheme: AppearancePreviewMode =
    activeNextTheme === 'system'
      ? 'auto'
      : activeNextTheme === 'dark' || activeNextTheme === 'light'
        ? activeNextTheme
        : profileData?.theme_preference || 'auto';

  const primaryAccount = useMemo(
    () =>
      accounts.find((acc: Account) => acc.id === profileData?.primary_account_id) ??
      accounts[0] ??
      null,
    [accounts, profileData?.primary_account_id],
  );

  const primaryCardColor = primaryAccount
    ? primaryAccount.color || primaryAccount.institution?.brand_color_primary
    : null;

  useEffect(() => {
    if (isLoadingAccounts || accounts.length === 0) {
      return;
    }
    const focusAccount =
      primaryAccount ||
      accounts.find((a: Account) => a.type !== 'credit_card') ||
      accounts[0];
    const institutionId = focusAccount?.institution_id;
    if (
      institutionId &&
      preferredRate?.institutionName !== focusAccount?.institution?.name
    ) {
      void updateRateContext(institutionId);
    }
  }, [
    accounts,
    isLoadingAccounts,
    preferredRate,
    primaryAccount,
    updateRateContext,
  ]);

  // The same total as Inicio without debts, so the two screens never show different figures.
  const currencySummary = useMemo(() => {
    const rate = preferredRate?.rate || null;
    return { ...settingsCurrencySummary(accounts, activeCurrency, rate), rate };
  }, [accounts, activeCurrency, preferredRate]);
  const currencyTotal = currencySummary.total;
  const waitingTotal = waitingForRate(
    currencyTotal.kind === 'separate',
    Boolean(currencySummary.rate),
    rateUnavailable,
  );

  const isProfileDirty =
    currentFullName !== baseFullName ||
    currentPhone !== basePhone ||
    currentBio !== baseBio;

  const handleAvatarFileSelect = async (file: File) => {
    if (!profileData?.id) {
      return;
    }
    if (!file.type.startsWith('image/')) {
      toast.error(tp('toasts.invalidImage'), { testId: 'avatar-error-invalid' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error(tp('toasts.imageTooBig'), { testId: 'avatar-error-too-big' });
      return;
    }

    setIsUploading(true);
    try {
      const response = await uploadAvatar({
        file,
        userId: profileData.id,
      });
      updateProfile(
        { avatar_url: response.url },
        {
          onSuccess: () => {
            toast.success(tp('toasts.photoSaved'));
          },
          onError: (error) => {
            toast.error(tp('toasts.photoError', { message: error.message }));
          },
        },
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : tp('toasts.imageError');
      toast.error(message);
    } finally {
      setIsUploading(false);
    }
  };

  const handleSelectPrimaryAccount = (accountId: string) => {
    updateProfile(
      { primary_account_id: accountId },
      {
        onSuccess: () => {
          toast.success(tp('toasts.primarySaved'));
        },
        onError: (error) => {
          toast.error(tp('toasts.primaryError', { message: error.message }));
        },
      },
    );
  };

  const handleThemeChange = (nextMode: AppearancePreviewMode) => {
    setTheme(nextMode === 'auto' ? 'system' : nextMode);
    updateProfile(
      { theme_preference: nextMode },
      {
        onError: (error) => {
          toast.error(tp('toasts.themeError', { message: error.message }));
        },
      },
    );
  };

  const handleCurrencyChange = (nextCurrency: CurrencyCode) => {
    setCurrencyPreference(nextCurrency, {
      onSuccess: () => toast.success(tp('toasts.currencySaved', { currency: nextCurrency })),
    });
  };

  const handleSaveProfile = () => {
    const trimmedName = currentFullName.trim();
    if (!trimmedName) {
      toast.error(tp('toasts.nameRequired'));
      return;
    }

    updateProfile(
      // The tab shows name, phone and bio: all three are saved.
      { full_name: trimmedName, phone: currentPhone, bio: currentBio },
      {
        onSuccess: () => {
          setDraft((prev) => ({
            ...prev,
            fullName: undefined,
            phone: undefined,
            bio: undefined,
          }));
          toast.success(tp('toasts.profileSaved'));
        },
        onError: (error) => {
          toast.error(tp('toasts.profileError', { message: error.message }));
        },
      },
    );
  };

  const handleSignOut = async () => {
    queryClient.clear();
    await signOut();
    router.push('/sign-in');
  };

  // A tab that moved: nothing to show while the new place opens.
  if (movedTo) return null;

  if (isLoadingProfile || (isLoadingAccounts && accounts.length === 0)) {
    return (
      <div className="flex flex-col gap-6 pt-4">
        <Skeleton variant="panel" label={tp('loading')} />
        <Skeleton variant="line" className="w-64" />
        <Skeleton variant="panel" />
      </div>
    );
  }

  const displayGoal = Number.isFinite(savedGoal) && savedGoal > 0 ? savedGoal : 0;

  return (
    <div className="flex flex-col">
      {/* The workshop takes the whole width: the account card belongs to the person's own tabs. */}
      {activeTab === 'taller' ? null : (
      <SettingsHero
        fullName={currentFullName}
        email={profileData?.email}
        avatarUrl={profileData?.avatar_url || null}
        accounts={accounts}
        primaryAccountId={profileData?.primary_account_id}
        activeCurrency={activeCurrency}
        monthlyGoal={displayGoal}
        isUploading={isUploading}
        onAvatarFileSelect={(file) => {
          void handleAvatarFileSelect(file);
        }}
        onSelectPrimaryAccount={handleSelectPrimaryAccount}
        onEditCard={(accountId) => openModal('account', { accountId })}
        onAddAccount={() => openModal('account')}
      />
      )}

      {/* Phones: the sections fill at least one screen so the profile card can always scroll away,
          and the page rests either on the card or on the tabs (scroll snap on the shell's main). */}
      <div
        data-testid="settings-sections"
        ref={sectionsRef}
        onTouchStart={handleSwipeStart}
        onTouchMove={handleSwipeMove}
        onTouchEnd={handleSwipeEnd}
        onTouchCancel={handleSwipeCancel}
        className="flex flex-col max-md:snap-start max-md:min-h-[calc(100dvh-env(safe-area-inset-top))]"
      >
      <div className="mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-5 md:pt-6">
        <Tabs
          aria-label={t('sections')}
          idPrefix="settings"
          options={settingsTabs}
          value={activeTab}
          onChange={chooseTab}
          fullBleedMobile
        />
      </div>

      {activeTab === 'currency' ? (
        <div
          id="settings-panel-currency"
          role="tabpanel"
          aria-labelledby="settings-currency"
          data-enter={enterFrom}
          className="y2-tab-panel mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start"
        >
          <div className="lg:col-span-7 rounded-panel border health-card-ink p-5 md:p-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="small health-card-ink-muted">
                  {tp('currency.combined')}
                </p>
                <div
                  data-testid="settings-currency-total"
                  data-kind={waitingTotal ? 'waiting' : currencyTotal.kind}
                  data-total={currencyTotal.kind === 'separate' ? undefined : currencyTotal.total}
                  data-currency={currencyTotal.kind === 'separate' ? undefined : currencyTotal.currency}
                >
                  {waitingTotal ? (
                    <Skeleton variant="line" className="mt-2 h-8 w-48" />
                  ) : currencyTotal.kind === 'separate' ? (
                    <p className="title text-current mt-1 tabular-nums">
                      {currencyTotal.totals
                        .map((t) => formatMoney(t.amount, { currency: t.currency as CurrencyCode }))
                        .join(' + ')}
                    </p>
                  ) : (
                    <div className="mt-1 flex items-baseline gap-2">
                      {currencyTotal.kind === 'combined' ? (
                        <span aria-label={th('approximate')} className="title health-card-ink-muted">
                          ≈
                        </span>
                      ) : null}
                      <Money
                        value={currencyTotal.total}
                        currency={currencyTotal.currency as CurrencyCode}
                        size="l"
                        className="block text-current"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col items-start sm:items-end gap-1.5">
                <span className="label health-card-ink-muted">
                  {tp('currency.main')}
                </span>
                <div
                  role="group"
                  aria-label={tp('currency.choose')}
                  className="inline-flex items-center gap-0.5 rounded-control health-card-ink-track p-0.5"
                >
                  {(['DOP', 'USD'] as CurrencyCode[]).map((curr) => {
                    const isSelected = activeCurrency === curr;
                    return (
                      <button
                        key={curr}
                        type="button"
                        data-testid={`preferences-currency-${curr}`}
                        aria-pressed={isSelected}
                        disabled={isSaving}
                        onClick={() => {
                          if (!isSelected) {
                            handleCurrencyChange(curr);
                          }
                        }}
                        className={cn(
                          TOUCH_AREA_Y,
                          'relative h-7 rounded-chip px-3 label transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                          isSelected
                            ? 'bg-canvas text-ink font-semibold'
                            : 'health-card-ink-muted hover:text-current',
                        )}
                      >
                        {curr}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div aria-hidden="true" className="h-px w-full health-card-ink-track" />

            <p className="small health-card-ink-muted">
              {tp('currency.note')}
            </p>
          </div>

          <div className="lg:col-span-5 flex flex-col gap-3">
            <h2 className="title-s text-ink">{tp('currency.breakdown')}</h2>
            <div className="flex flex-col divide-y divide-line border-t border-line">
              <div className="flex items-center justify-between gap-3 py-3 small">
                <span className="text-ink-2">{tp('currency.dop')}</span>
                <span className="font-semibold text-ink tabular-nums">
                  {formatMoney(currencySummary.dopTotal, { currency: 'DOP' })}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 py-3 small">
                <span className="text-ink-2">{tp('currency.usd')}</span>
                <span className="font-semibold text-ink tabular-nums">
                  {formatMoney(currencySummary.usdTotal, { currency: 'USD' })}
                </span>
              </div>
              {currencySummary.rate ? (
                <div className="flex items-center justify-between gap-3 py-3 small">
                  <span className="text-ink-2">{tp('currency.rate')}</span>
                  <span className="font-medium text-ink tabular-nums">
                    {currencySummary.rate.toFixed(2)} DOP / USD
                  </span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {activeTab === 'appearance' ? (
        <div
          id="settings-panel-appearance"
          role="tabpanel"
          aria-labelledby="settings-appearance"
          data-enter={enterFrom}
          className="y2-tab-panel w-full"
        >
          <AppearanceTabPanel
            value={currentTheme}
            primaryCardColor={primaryCardColor}
            onChange={handleThemeChange}
          />
        </div>
      ) : null}

      {activeTab === 'ideas' ? (
        <div
          id="settings-panel-ideas"
          role="tabpanel"
          aria-labelledby="settings-ideas"
          data-enter={enterFrom}
          className="y2-tab-panel w-full"
        >
          <IdeasTabPanel />
        </div>
      ) : null}

      {activeTab === 'taller' ? (
        <div
          id="settings-panel-taller"
          role="tabpanel"
          aria-labelledby="settings-taller"
          data-enter={enterFrom}
          className="y2-tab-panel w-full"
        >
          <WorkshopTabPanel />
        </div>
      ) : null}

      {activeTab === 'profile' ? (
        <div
          id="settings-panel-profile"
          role="tabpanel"
          aria-labelledby="settings-profile"
          data-enter={enterFrom}
          className="y2-tab-panel mx-auto w-full max-w-6xl px-5 md:px-6 lg:px-10 pt-6 flex flex-col gap-7"
        >
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field label={tp('profile.fullName')} htmlFor="pref-fullname">
                  <TextInput
                    id="pref-fullname"
                    value={currentFullName}
                    disabled={isSaving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, fullName: e.target.value }))
                    }
                  />
                </Field>

                <Field label={tp('profile.phone')} htmlFor="pref-phone" optional>
                  <TextInput
                    id="pref-phone"
                    type="tel"
                    value={currentPhone}
                    disabled={isSaving}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, phone: e.target.value }))
                    }
                  />
                </Field>

                <Field
                  label={tp('profile.bio')}
                  htmlFor="pref-bio"
                  optional
                  className="md:col-span-2"
                >
                  <textarea
                    id="pref-bio"
                    rows={3}
                    value={currentBio}
                    disabled={isSaving}
                    placeholder={tp('profile.bioPlaceholder')}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, bio: e.target.value }))
                    }
                    className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 body text-ink placeholder:text-ink-3 focus:border-action focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed resize-none"
                  />
                </Field>
              </div>

              {/* Always holds its place: appearing on the first keystroke, it pushed the rest down. */}
              <div
                data-testid="profile-unsaved-row"
                data-dirty={isProfileDirty || undefined}
                aria-hidden={!isProfileDirty || undefined}
                inert={!isProfileDirty}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3 pt-1',
                  'transition-[opacity,visibility] duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none',
                  isProfileDirty ? 'visible opacity-100' : 'invisible opacity-0',
                )}
              >
                <span className="small text-ink-2">
                  {tp('profile.unsaved')}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    disabled={isSaving}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        fullName: undefined,
                        phone: undefined,
                        bio: undefined,
                      }))
                    }
                  >
                    {tp('profile.discard')}
                  </Button>
                  <Button
                    variant="primary"
                    loading={isSaving}
                    loadingLabel={tp('goals.saving')}
                    onClick={handleSaveProfile}
                  >
                    {tp('profile.save')}
                  </Button>
                </div>
              </div>
            </div>

            <div className="border-t border-line pt-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="title-s text-ink">{t('language.label')}</h2>

              <Segmented<Locale>
                aria-label={t('language.choose')}
                size="sm"
                options={languageOptions}
                value={locale}
                onChange={setLocale}
              />
            </div>

            <div className="border-t border-line pt-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="title-s text-ink">{tp('profile.tourTitle')}</h2>
                <p className="small text-ink-2">
                  {tp('profile.tourBody')}
                </p>
              </div>

              <Button
                variant="secondary"
                size="sm"
                data-testid="tour-start"
                onClick={() => startAppTour()}
              >
                {tp('profile.tourStart')}
              </Button>
            </div>

            {/* Audit M10: these options moved next to what they adjust, so a
                person who still looks for them here finds the way there. */}
            <nav
              aria-labelledby="settings-elsewhere-title"
              data-testid="settings-elsewhere"
              className="border-t border-line pt-5 flex flex-col gap-1"
            >
              <h2 id="settings-elsewhere-title" className="title-s text-ink">
                {tp('profile.elsewhereTitle')}
              </h2>
              <p className="small text-ink-2">{tp('profile.elsewhereBody')}</p>
              <ul className="mt-2 flex flex-col divide-y divide-line">
                <ElsewhereLink
                  href="/transactions/emails"
                  testId="settings-elsewhere-emails"
                  icon={<Mail size={20} strokeWidth={1.75} />}
                  label={tp('profile.elsewhereEmails')}
                  hint={tp('profile.elsewhereEmailsHint')}
                />
                <ElsewhereLink
                  href="/accounts/import-accounts"
                  testId="settings-elsewhere-import"
                  icon={<FileSpreadsheet size={20} strokeWidth={1.75} />}
                  label={tp('profile.elsewhereImport')}
                  hint={tp('profile.elsewhereImportHint')}
                />
              </ul>
            </nav>

            <div className="border-t border-line pt-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <p className="small font-semibold text-ink">
                  {tp('profile.freeSoftware', { license: LICENSE_LABEL })}
                </p>
                <a
                  href={SOURCE_CODE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="settings-source-link"
                  className="small font-medium text-action hover:underline self-start"
                >
                  {tp('profile.sourceOnGithub')}
                </a>
              </div>

              <Button
                variant="secondary"
                onClick={() => {
                  void handleSignOut();
                }}
              >
                {tp('profile.signOut')}
              </Button>
            </div>
          </div>
      ) : null}
      </div>
    </div>
  );
}

function ElsewhereLink({
  href,
  testId,
  icon,
  label,
  hint,
}: {
  href: string;
  testId: string;
  icon: React.ReactNode;
  label: string;
  hint: string;
}) {
  return (
    <li>
      <Link
        href={href}
        data-testid={testId}
        className="flex min-h-14 items-center gap-3 py-3 transition-colors duration-150 hover:bg-surface-sunk focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
      >
        <span className="shrink-0 text-ink-2" aria-hidden>
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="body-strong text-ink">{label}</span>
          <span className="small text-ink-2">{hint}</span>
        </span>
        <ChevronRight size={16} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
      </Link>
    </li>
  );
}
