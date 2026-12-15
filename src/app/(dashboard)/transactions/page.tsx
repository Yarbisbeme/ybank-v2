'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useFilterStore } from '@/store/useFilterStore';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import { BankEmailsEntry } from '@/components/Transactions/BankEmailsEntry';
import TransactionFilterBar from '@/components/Transactions/TransactionFilterBar';
import { ScheduledEntry } from '@/components/Scheduled/ScheduledEntry';
import { WeekAheadBlock } from '@/components/Scheduled/WeekAheadBlock';

export default function TransactionsLedgerPage() {
  const t = useTranslations('movements');
  const searchParams = useSearchParams();
  const { setFilter, clearFilters } = useFilterStore();

  useEffect(() => {
    const tagId = searchParams.get('tagId');
    const type = searchParams.get('type');
    const accountId = searchParams.get('accountId');
    const categoryId = searchParams.get('categoryId');
    const searchQuery = searchParams.get('search');

    if (tagId) {
      setFilter('tagId', tagId);
    }
    if (type === 'expense' || type === 'income' || type === 'transfer') {
      setFilter('type', type);
    }
    if (accountId) {
      setFilter('accountId', accountId);
    }
    if (categoryId) {
      setFilter('categoryId', categoryId);
    }
    if (searchQuery) {
      setFilter('search', decodeURIComponent(searchQuery));
    }

    return () => {
      clearFilters();
    };
  }, [searchParams, setFilter, clearFilters]);

  return (
    <div className="flex flex-1 flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="title-l text-ink">{t('title')}</h1>
        <div className="flex items-center gap-2">
          <ScheduledEntry />
          <BankEmailsEntry />
        </div>
      </div>

      <section
        aria-label={t('listLabel')}
        data-tour="transactions-ledger"
        className="flex flex-1 flex-col gap-4"
      >
        <TransactionFilterBar variant="ledger" />
        <WeekAheadBlock />
        <ClientTransactionTable
          bare
          groupByDay
          showAccountName
          showDue
        />
      </section>
    </div>
  );
}
