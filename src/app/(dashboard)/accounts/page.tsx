'use client';

import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useClearFiltersOnLeave } from '@/hooks/useScreenFilters';
import AccountStageSelector from '@/components/accounts/AccountStageSelector';
import ArchivedAccounts from '@/components/accounts/ArchivedAccounts';
import { useMovementsLensTitle } from '@/components/accounts/MovementsLensTitle';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import TransactionFilterBar from '@/components/Transactions/TransactionFilterBar';

export default function AccountsPage() {
  const t = useTranslations('movements');
  const tNav = useTranslations('nav');
  const searchParams = useSearchParams();
  const initialAccountId = searchParams.get('accountId') || '';
  const title = useMovementsLensTitle(t('title'));
  // The ledger lens stays while the person swipes between accounts, not once they leave (M9).
  useClearFiltersOnLeave();

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">{tNav('accounts')}</h1>
      <div className="flex flex-col gap-3">
        <AccountStageSelector initialAccountId={initialAccountId} />
      </div>

      <section aria-label={t('title')} data-testid="accounts-movements" className="flex flex-col gap-3">
        <TransactionFilterBar bare title={title} />

        <ClientTransactionTable bare />
      </section>

      {/* At the end, after the movements (Cuentas critique point 7, 2026-12-21): between the
          summary and the movements it cut the page at the place you read most. */}
      <ArchivedAccounts />
    </div>
  );
}
