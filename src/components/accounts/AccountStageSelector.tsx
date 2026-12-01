'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAccounts, useProfile } from '@/hooks/useCatalogs';
import { useModalStore } from '@/store/useModalStore';
import { primaryCardIdOf, visibleCards } from '@/lib/credit-card';
import AccountCarousel from './AccountCarousel';
import AccountInsightSection from './AccountInsightSection';

/** Unified tonal-wash stage on /accounts pairing CardStack with AccountInsightSection. */
export default function AccountStageSelector({
  initialAccountId,
}: {
  initialAccountId?: string;
}) {
  const router = useRouter();
  const openModal = useModalStore((state) => state.openModal);
  const { data: accounts = [] } = useAccounts();
  const { data: profile } = useProfile();

  const requestedId =
    initialAccountId || profile?.primary_account_id || visibleCards(accounts)[0]?.id || null;
  // A link to the dollar side of a dual card opens the card it belongs to.
  const targetId = requestedId ? primaryCardIdOf(requestedId, accounts) : null;

  useEffect(() => {
    if (accounts.length === 0 || !targetId || initialAccountId === targetId) {
      return;
    }
    router.replace(`/accounts?accountId=${targetId}`, { scroll: false });
  }, [accounts.length, initialAccountId, targetId, router]);

  return (
    <AccountCarousel
      activeAccountId={targetId}
      // replace, not push: one history entry per swiped card would make Back
      // walk through every card instead of leaving the page.
      onActiveAccountChange={(acc) =>
        router.replace(`/accounts?accountId=${acc.id}`, { scroll: false })
      }
      onActiveCardClick={(acc) => openModal('account', { accountId: acc.id })}
      showFooterSummary={false}
      layoutMode="stack"
      sideContent={<AccountInsightSection />}
    />
  );
}
