'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useFilterStore } from '@/store/useFilterStore';
import { useClearFiltersOnLeave } from '@/hooks/useScreenFilters';
import { filtersFromParams } from '@/lib/filter-params';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import { BankEmailsEntry } from '@/components/Transactions/BankEmailsEntry';
import { MovementsMonth } from '@/components/Transactions/MovementsMonth';
import TransactionFilterBar from '@/components/Transactions/TransactionFilterBar';
import { ScheduledEntry } from '@/components/Scheduled/ScheduledEntry';
import { WeekAheadBlock } from '@/components/Scheduled/WeekAheadBlock';
import { useDayOutAside } from '@/components/Transactions/useDayOutAside';

export default function TransactionsLedgerPage() {
  const t = useTranslations('movements');
  const searchParams = useSearchParams();
  const setFilters = useFilterStore((s) => s.setFilters);
  const dayAside = useDayOutAside();
  useClearFiltersOnLeave();

  // A link can carry filters (a tag or category picked in the search). The address owns only the
  // keys it carries: removing one chip drops one key, and the search, type and dates the person
  // chose stay (audit A7).
  const previousParams = useRef<URLSearchParams | null>(null);
  useEffect(() => {
    setFilters(filtersFromParams(searchParams, previousParams.current));
    previousParams.current = new URLSearchParams(searchParams.toString());
  }, [searchParams, setFilters]);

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
        <MovementsMonth />
        <WeekAheadBlock />
        <ClientTransactionTable
          bare
          airyOnPhones
          dayAside={dayAside}
          groupByDay
          showAccountName
          showDue
        />
      </section>
    </div>
  );
}
