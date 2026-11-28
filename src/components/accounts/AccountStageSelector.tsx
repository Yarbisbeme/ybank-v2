'use client';

import { useEffect } from 'react';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { useModalStore } from '@/store/useModalStore';
import AccountCarousel from './AccountCarousel';
import AccountInsightSection from './AccountInsightSection';

function syncAccountUrl(accountId: string) {
  if (typeof window !== 'undefined') {
    window.history.replaceState(
      null,
      '',
      `/accounts?accountId=${encodeURIComponent(accountId)}`,
    );
  }
}

/** Unified tonal-wash stage on /accounts pairing CardStack with AccountInsightSection. */
export default function AccountStageSelector({
  initialAccountId,
}: {
  initialAccountId?: string;
}) {
  const openModal = useModalStore((state) => state.openModal);
  const { data: accounts = [] } = useAccounts();
  const { data: profile } = useProfile();

  const targetId =
    initialAccountId || profile?.primary_account_id || accounts[0]?.id || null;

  useEffect(() => {
    if (accounts.length === 0 || initialAccountId || !targetId) {
      return;
    }
    syncAccountUrl(targetId);
  }, [accounts.length, initialAccountId, targetId]);

  return (
    <AccountCarousel
      activeAccountId={targetId}
      // replaceState, not router.replace: avoids an App Router RSC transition
      // on every swiped card that blocks the first tap on BottomNav in mobile PWA.
      onActiveAccountChange={(acc) => syncAccountUrl(acc.id)}
      onActiveCardClick={(acc) => openModal('account', { accountId: acc.id })}
      showFooterSummary={false}
      layoutMode="stack"
      sideContent={<AccountInsightSection />}
    />
  );
}
