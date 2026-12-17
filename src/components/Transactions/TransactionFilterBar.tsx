'use client';

import { useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useAccounts, useCategories, useTags, useTransactionsList } from '@/hooks/useCatalogs';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { useFilterStore } from '@/store/useFilterStore';
import { useDraftSearch } from '@/hooks/useDraftSearch';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { SearchSelectOption } from '@/components/molecules';
import { FilterBar, type ActiveFilterChipItem } from '@/components/organisms';
import { buildActiveFilterChips, countLedgerFilters, type FilterChipKind } from './transactions-ledger';

export interface TransactionFilterBarProps {
  bare?: boolean;
  variant?: 'default' | 'ledger';
  title?: React.ReactNode;
}

/** Connects FilterBar organism to Zustand filter store and category tree. */
export default function TransactionFilterBar({
  bare = false,
  variant = 'default',
  title,
}: TransactionFilterBarProps = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('movements');
  const locale = useLocale() as Locale;

  const {
    type,
    categoryId,
    startDate,
    endDate,
    tagId,
    accountId,
    search,
    setFilter,
    clearFilters,
  } = useFilterStore();
  const commitSearch = useCallback((value: string | null) => setFilter('search', value), [setFilter]);
  const [searchDraft, setSearchDraft] = useDraftSearch(search ?? null, commitSearch);
  const { data: categoriesTree = [] } = useCategories();
  const { data: tags = [] } = useTags();
  const { data: accounts = [] } = useAccounts();
  const { data: txData, isLoading: isLoadingTx } = useTransactionsList();
  const totalItemsInView = useSelectionStore((state) => state.totalItemsInView);

  const urlAccountId = searchParams.get('accountId');
  const effectiveAccountId = accountId ?? urlAccountId;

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

  const dropUrlParam = (key: string) => {
    if (!searchParams.has(key)) {
      return;
    }
    const next = new URLSearchParams(searchParams.toString());
    next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `/transactions?${qs}` : '/transactions');
  };

  const activeChips: ActiveFilterChipItem[] = (() => {
    if (variant !== 'ledger') {
      return [];
    }

    const raw = buildActiveFilterChips({
      type,
      categoryId,
      startDate,
      endDate,
      tagId,
      accountId: effectiveAccountId,
      categories: categoriesTree,
      tags,
      accounts,
      typeLabels: {
        income: t('types.income'),
        expense: t('types.expense'),
        transfer: t('types.transfer'),
      },
      dateRangeLabel: (start, end) =>
        [
          start ? shortDate(start, locale) : '…',
          end ? shortDate(end, locale) : '…',
        ].join(' – '),
    });

    const removeHandlers: Record<FilterChipKind, () => void> = {
      tag: () => {
        setFilter('tagId', null);
        dropUrlParam('tagId');
      },
      account: () => {
        setFilter('accountId', null);
        dropUrlParam('accountId');
      },
      type: () => {
        setFilter('type', null);
        dropUrlParam('type');
      },
      category: () => {
        setFilter('categoryId', null);
        dropUrlParam('categoryId');
      },
      date: () => {
        setFilter('startDate', null);
        setFilter('endDate', null);
      },
    };

    return raw.map((chip) => ({
      id: chip.id,
      label: t(`filterChips.${chip.id}`, { value: chip.value }),
      onRemove: removeHandlers[chip.id],
    }));
  })();

  // Note: URL ?accountId scopes a single account's ledger (e.g. from /accounts or date-range audit)
  // so it stays visible as a chip without inflating the "Filtros (N)" count on user filters.
  const filterCountOverride =
    variant === 'ledger'
      ? countLedgerFilters({
          type,
          categoryId,
          startDate,
          endDate,
          tagId,
          accountId: null,
        })
      : undefined;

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
      search={searchDraft}
      onSearchChange={setSearchDraft}
      onClearFilters={() => {
        clearFilters();
        // Preserve ?accountId scope when clearing date/type/search filters; clear tag/type URL params.
        if (searchParams.has('tagId') || searchParams.has('type') || searchParams.has('categoryId') || searchParams.has('search')) {
          const next = new URLSearchParams();
          if (urlAccountId) {
            next.set('accountId', urlAccountId);
          }
          const qs = next.toString();
          router.replace(qs ? `/transactions?${qs}` : '/transactions');
        }
      }}
      hasActiveFilters={hasActiveFilters}
      filterCountOverride={filterCountOverride}
      activeChips={activeChips}
      title={title}
      hideControls={hideControls}
      bare={bare}
      ledger={variant === 'ledger'}
    />
  );
}
