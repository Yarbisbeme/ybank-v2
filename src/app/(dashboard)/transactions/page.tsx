'use client';

import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFilterStore } from '@/store/useFilterStore';
import { SearchSelect, type SearchSelectOption } from '@/components/molecules';
import ClientTransactionTable from '@/components/Transactions/ClientTransactionTable';
import TransactionFilterBar from '@/components/Transactions/TransactionFilterBar';
import {
  inferPeriodPreset,
  resolvePeriodRange,
  type PeriodPreset,
} from '@/components/Transactions/transactions-ledger';

const BASE_PERIOD_OPTIONS: SearchSelectOption[] = [
  { id: 'all', label: 'Todo' },
  { id: 'month', label: 'Este mes' },
  { id: 'lastMonth', label: 'Mes pasado' },
  { id: '7d', label: '7 días' },
];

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

  const periodOptions = useMemo<SearchSelectOption[]>(() => {
    if (periodPreset === 'custom') {
      return [
        ...BASE_PERIOD_OPTIONS,
        { id: 'custom', label: 'Personalizado', disabled: true },
      ];
    }
    return BASE_PERIOD_OPTIONS;
  }, [periodPreset]);

  const handlePeriodChange = (next: string) => {
    if (!next || next === 'custom') {
      return;
    }
    setFilters(resolvePeriodRange(next as PeriodPreset));
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <h1 className="title-l text-ink">Movimientos</h1>

        <div className="w-full sm:w-44 shrink-0">
          <SearchSelect
            aria-label="Período"
            placeholder="Período..."
            options={periodOptions}
            value={periodPreset}
            onChange={handlePeriodChange}
          />
        </div>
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
