'use client';

import { useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFilterStore } from '@/store/useFilterStore';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import TransactionFilterBar from '@/components/Transactions/TransactionFilterBar';
import {
  inferPeriodPreset,
  resolvePeriodRange,
  type PeriodPreset,
} from '@/components/Transactions/transactions-ledger';

export default function TransactionsLedgerPage() {
  const searchParams = useSearchParams();
  const { startDate, endDate, setFilter, setFilters, clearFilters } =
    useFilterStore();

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

  const periodPreset = inferPeriodPreset(startDate, endDate);

  const handlePeriodChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value as PeriodPreset;
    setFilters(resolvePeriodRange(next));
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="title-l text-ink">Movimientos</h1>

        <select
          aria-label="Período"
          value={periodPreset}
          onChange={handlePeriodChange}
          className="h-9 rounded-control border border-line bg-surface px-3 small font-medium text-ink transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 cursor-pointer"
        >
          <option value="all">Todo</option>
          <option value="month">Este mes</option>
          <option value="lastMonth">Mes pasado</option>
          <option value="7d">7 días</option>
          {periodPreset === 'custom' ? (
            <option value="custom" disabled>
              Personalizado
            </option>
          ) : null}
        </select>
      </div>

      <section aria-label="Listado de movimientos" className="flex flex-col gap-5">
        <TransactionFilterBar variant="ledger" />
        <ClientTransactionTable
          groupByDay
          showAccountName
          showFilterSummary
        />
      </section>
    </div>
  );
}
