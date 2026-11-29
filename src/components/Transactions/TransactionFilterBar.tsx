'use client';

import { useMemo } from 'react';
import { useCategories, useTransactionsList } from '@/hooks/useCatalogs';
import { useFilterStore } from '@/store/useFilterStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { SearchSelectOption } from '@/components/molecules';
import { FilterBar } from '@/components/organisms';

export interface TransactionFilterBarProps {
  bare?: boolean;
  variant?: 'default' | 'ledger';
  title?: string;
}

/** Connects FilterBar organism to Zustand filter store and category tree. */
export default function TransactionFilterBar({
  bare = false,
  variant = 'default',
  title,
}: TransactionFilterBarProps = {}) {
  const {
    type,
    categoryId,
    startDate,
    endDate,
    tagId,
    search,
    setFilter,
    clearFilters,
  } = useFilterStore();
  const { data: categoriesTree = [] } = useCategories();
  const { data: txData, isLoading: isLoadingTx } = useTransactionsList();
  const totalItemsInView = useSelectionStore((state) => state.totalItemsInView);

  const categoryOptions: SearchSelectOption[] = useMemo(() => {
    const result: SearchSelectOption[] = [];
    for (const parent of categoriesTree) {
      const matchesParent = !type || type === 'transfer' || parent.type === type;
      if (matchesParent) {
        result.push({ id: parent.id, label: parent.name });
      }
      for (const child of parent.subcategories ?? []) {
        const matchesChild = !type || type === 'transfer' || child.type === type;
        if (matchesChild) {
          result.push({
            id: child.id,
            label: child.name,
            subLabel: parent.name,
          });
        }
      }
    }
    return result;
  }, [categoriesTree, type]);

  const hasActiveFilters = Boolean(
    type || categoryId || startDate || endDate || tagId || search,
  );
  const totalCount = txData?.total ?? totalItemsInView;
  const hideControls =
    bare && !isLoadingTx && totalCount === 0 && !hasActiveFilters;

  return (
    <FilterBar
      type={type}
      onTypeChange={(next) => setFilter('type', next)}
      categoryId={categoryId}
      onCategoryChange={(next) => setFilter('categoryId', next)}
      categoryOptions={categoryOptions}
      startDate={startDate}
      endDate={endDate}
      onDateRangeChange={(range) => {
        setFilter('startDate', range.startDate);
        setFilter('endDate', range.endDate);
      }}
      search={search ?? ''}
      onSearchChange={(q) => setFilter('search', q.trim() ? q : null)}
      onClearFilters={clearFilters}
      hasActiveFilters={hasActiveFilters}
      title={title}
      hideControls={hideControls}
      bare={bare}
      ledger={variant === 'ledger'}
    />
  );
}
