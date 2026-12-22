'use client';

import { useEffect } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Trophy } from 'lucide-react';
import { toast } from '@/components/atoms';
import { useAnySheetOpen } from '@/components/organisms';
import { useCardUnlocks } from '@/hooks/useCardUnlocks';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { tryTargetAccount, unlockTab, unlocksToAnnounce, type CardUnlockKey } from '@/lib/card-unlocks';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { useCardInFocusStore } from '@/store/useCardInFocusStore';
import { useModalStore } from '@/store/useModalStore';

/** Shared with the card editor, which marks the earned keys as seen when their tab is shown. */
const UNLOCKS_SEEN_KEY = 'ybank.cardUnlocks.lastSeen';
/** Keys already announced on this device: each logro is told once (audit M13). */
export const UNLOCKS_ANNOUNCED_KEY = 'ybank.cardUnlocks.announced';

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readAnnounced(): string[] {
  try {
    const parsed: unknown = JSON.parse(readStorage(UNLOCKS_ANNOUNCED_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Tells the person, once per device, that a finish or the free color was earned, with a way to
 * try it on the card they are looking at. Earned things used to wait silently behind a tab.
 * It waits for any open sheet to close, so it never covers a form.
 */
export function UnlockAnnouncer() {
  const t = useTranslations('cardUnlocks');
  const locale = useLocale();
  const { data: unlocks } = useCardUnlocks();
  const { data: accounts, isSuccess: accountsLoaded } = useAccounts();
  const { data: profile } = useProfile();
  const sheetOpen = useAnySheetOpen();
  const modalOpen = useModalStore((s) => s.isOpen);
  const openModal = useModalStore((s) => s.openModal);
  const inFocus = useCardInFocusStore((s) => s.accountId);

  useEffect(() => {
    if (!unlocks || !accountsLoaded || sheetOpen || modalOpen) return;
    const announced = readAnnounced();
    const keys = unlocksToAnnounce(unlocks, readStorage(UNLOCKS_SEEN_KEY), announced);
    if (keys.length === 0) return;
    try {
      window.localStorage.setItem(UNLOCKS_ANNOUNCED_KEY, JSON.stringify([...announced, ...keys]));
    } catch {
      // Private mode: the notice may show again on the next visit, which is harmless.
    }

    const target = tryTargetAccount({
      inFocus,
      primary: profile?.primary_account_id,
      accounts: accounts ?? [],
    });

    const names = keys.map((key: CardUnlockKey) => t(`items.${key}`));
    const items = new Intl.ListFormat(INTL_LOCALE[locale as keyof typeof INTL_LOCALE] ?? locale, {
      type: 'conjunction',
    }).format(names);

    toast(t('earned', { items }), {
      testId: 'unlock-notice',
      duration: 8000,
      icon: (
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-chip bg-lime text-lime-ink">
          <Trophy size={14} strokeWidth={2} aria-hidden />
        </span>
      ),
      action: target
        ? {
            label: t('try'),
            onClick: () => openModal('account', { accountId: target, accountTab: unlockTab(keys[0]) }),
          }
        : undefined,
    });
  }, [unlocks, accountsLoaded, accounts, sheetOpen, modalOpen, inFocus, profile?.primary_account_id, openModal, t, locale]);

  return null;
}
