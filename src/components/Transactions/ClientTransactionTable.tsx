'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { TRANSACTIONS_PAGE_SIZE } from '@/lib/transaction-keys';
import { useAccounts, useTransactionsList } from '@/hooks/useCatalogs';
import { useFilterStore } from '@/store/useFilterStore';
import { useModalStore } from '@/store/useModalStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useYBankStore } from '@/store/useYBankStore';
import { Button, IconButton, Money } from '@/components/atoms';
import { useTranslations } from 'next-intl';
import { TransactionTable, type MoveRowData } from '@/components/organisms';
import { summarizeByCurrency } from './transactions-ledger';
import { DueRows } from '@/components/Scheduled/DueRows';
import { useDueRows } from '@/components/Scheduled/useDueRows';
import type { TransactionFormData } from '@/types';

export interface ClientTransactionTableProps {
  compactMobileLimit?: number;
  fixedLimit?: number;
  bare?: boolean;
  /** Phones: rows parted by space, with no lines (Inicio, 2026-12-20). */
  airyOnPhones?: boolean;
  groupByDay?: boolean;
  showAccountName?: boolean;
  showFilterSummary?: boolean;
  /** Movimientos: the scheduled dates waiting for the person open today's group. */
  showDue?: boolean;
  /** Grouped by day: what each day's header shows on its right (useDayOutAside). */
  dayAside?: (dateKey: string) => ReactNode;
  /** Inicio while "Primeros pasos" guides: an empty list says so without a button of its own. */
  quietEmpty?: boolean;
}

/** Connects TransactionTable organism to React Query pagination, filters, and direct multi-selection. */
export default function ClientTransactionTable({
  compactMobileLimit,
  fixedLimit,
  bare = false,
  airyOnPhones = false,
  groupByDay = false,
  showAccountName = false,
  showFilterSummary = false,
  showDue = false,
  dayAside,
  quietEmpty = false,
}: ClientTransactionTableProps = {}) {
  const searchParams = useSearchParams();
  const openModal = useModalStore((state) => state.openModal);
  const t = useTranslations('movements');

  const {
    selectedTx,
    setSelectedTx,
    toggleSingleTx,
    clearSelection,
    setTotalItemsInView,
  } = useSelectionStore();

  const { currency } = useYBankStore();
  const urlAccountId = searchParams.get('accountId');
  const { data: accounts = [], isLoading: isLoadingAccounts } = useAccounts();

  const filters = useFilterStore();
  // Scope transfers to an account only when explicitly filtered by account (?accountId or store filter),
  // never falling back to preferredAccountId / accounts[0] on the global ledger.
  const activeAccountId = urlAccountId || filters.accountId || null;

  const filterSignature = JSON.stringify([
    urlAccountId,
    filters.type,
    filters.categoryId,
    filters.startDate,
    filters.endDate,
    filters.tagId,
    filters.search,
  ]);
  const [pageState, setPageState] = useState({
    signature: filterSignature,
    page: 1,
  });
  const currentPage =
    pageState.signature === filterSignature ? pageState.page : 1;
  const setCurrentPage = (page: number) =>
    setPageState({ signature: filterSignature, page });

  const {
    data,
    isLoading: isLoadingTx,
    isError,
    refetch,
    isPlaceholderData,
  } = useTransactionsList(currentPage);

  // The query the rows on screen answer. While the next query loads, React Query
  // keeps showing the previous rows (placeholder), so the key only moves once the
  // new rows arrive: that is when they stagger in (TransactionTable).
  const requestedListKey = `${filterSignature}|${currentPage}`;
  const [shownListKey, setShownListKey] = useState(requestedListKey);
  if (!isPlaceholderData && !isLoadingTx && shownListKey !== requestedListKey) {
    setShownListKey(requestedListKey);
  }

  const transactions = useMemo(
    // Online rows and offline cached ones both carry what a row shows.
    () => (data?.transactions ?? []) as unknown as MoveRowData[],
    [data?.transactions],
  );
  // «Por confirmar» (Movimientos only): the scheduled dates waiting for the person open Hoy. A date
  // confirmed here keeps its row, so its new movement is held back from the list until leaving.
  const due = useDueRows(
    {
      type: filters.type === 'income' || filters.type === 'expense' || filters.type === 'transfer' ? filters.type : null,
      accountId: activeAccountId,
      startDate: filters.startDate,
      endDate: filters.endDate,
    },
    showDue && groupByDay,
  );
  const dueRows = due.rows;
  const hiddenIds = due.hiddenTransactionIds;
  const ledgerRows = useMemo(
    () => (hiddenIds.size === 0 ? transactions : transactions.filter((tx) => !tx.id || !hiddenIds.has(tx.id))),
    [transactions, hiddenIds],
  );
  const todayLead =
    showDue && groupByDay && currentPage === 1 && dueRows.length > 0 ? (
      <DueRows rows={dueRows} today={due.today} />
    ) : undefined;
  const totalItems = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / TRANSACTIONS_PAGE_SIZE));
  const isQueryLoading =
    isLoadingTx || (isLoadingAccounts && accounts.length === 0);

  useEffect(() => {
    setTotalItemsInView(totalItems);
  }, [totalItems, setTotalItemsInView]);

  useEffect(() => {
    const state = useSelectionStore.getState();
    if (Object.keys(state.selectedTx).length > 0 || state.isSelectionMode) {
      state.clearSelection();
    }
  }, [
    filters.type,
    filters.categoryId,
    filters.startDate,
    filters.endDate,
    filters.tagId,
    filters.search,
  ]);

  const selectedIds = useMemo(
    () => new Set(Object.keys(selectedTx)),
    [selectedTx],
  );
  const selectionActive = selectedIds.size > 0;

  useEffect(() => {
    if (!selectionActive) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        clearSelection();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectionActive, clearSelection]);

  const selectionSummary = useMemo(
    () => summarizeByCurrency(Object.values(selectedTx) as MoveRowData[], currency),
    [selectedTx, currency],
  );

  const filterSummary = useMemo(
    () => summarizeByCurrency(transactions, currency),
    [transactions, currency],
  );

  const selectableVisible = useMemo(
    () => transactions.filter((tx) => Boolean(tx.id)),
    [transactions],
  );
  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((tx) => selectedIds.has(tx.id as string));

  const handleToggleAllVisible = () => {
    const nextMap = { ...selectedTx };
    if (allVisibleSelected) {
      for (const tx of selectableVisible) {
        if (tx.id) {
          delete nextMap[tx.id];
        }
      }
    } else {
      for (const tx of selectableVisible) {
        if (tx.id) {
          nextMap[tx.id] = tx;
        }
      }
    }
    setSelectedTx(nextMap);
  };

  const hasActiveFilters = Boolean(
    filters.type ||
      filters.categoryId ||
      filters.startDate ||
      filters.endDate ||
      filters.tagId ||
      filters.search,
  );

  const handleSelectTransaction = (tx: MoveRowData) => {
    if (tx.is_split_child || !tx.id) {
      return;
    }
    openModal('transaction', {
      transactionId: tx.id,
      accountId: tx.account_id,
      // A list row carries the fields the form reads (see TransactionModalWrapper).
      initialData: tx as unknown as TransactionFormData,
    });
  };

  const handleEditTransaction = (tx: MoveRowData) => {
    if (tx.is_split_child || !tx.id) {
      return;
    }
    openModal('transaction', {
      transactionId: tx.id,
      accountId: tx.account_id,
      initialData: tx as unknown as TransactionFormData,
      forceEditMode: true,
    });
  };

  const hasDateFilter = Boolean(filters.startDate || filters.endDate);
  // Offline the filters run over what this device has (useTransactionsList): the screen says the
  // result may be incomplete instead of presenting it as the whole history.
  const isOfflineView =
    hasActiveFilters && Boolean((data as { offline?: boolean } | undefined)?.offline) && !isPlaceholderData;
  const emptyKind = isOfflineView
    ? 'offline'
    : hasActiveFilters
      ? hasDateFilter
        ? 'period'
        : 'filtered'
      : urlAccountId
        ? 'account'
        : 'none';
  const emptyTitle = isOfflineView
    ? t('empty.offline')
    : hasActiveFilters
    ? hasDateFilter
      ? t('empty.period')
      : t('empty.filtered')
    : urlAccountId
      ? t('empty.account')
      : t('empty.none');
  const emptyDescription = isOfflineView
    ? t('empty.offlineBody')
    : hasActiveFilters
    ? t('empty.filteredBody')
    : t('empty.body');
  const emptyAction = hasActiveFilters ? (
    <Button variant="secondary" onClick={filters.clearFilters}>
      {t('empty.clearFilters')}
    </Button>
  ) : quietEmpty ? undefined : (
    <Button
      variant="primary"
      className="y2-appear"
      onClick={() => openModal('transaction')}
      data-testid="movements-empty-add"
    >
      {t('empty.add')}
    </Button>
  );

  const fullTable = (
    <TransactionTable
      transactions={ledgerRows}
      todayLead={todayLead}
      activeAccountId={activeAccountId}
      isLoading={isQueryLoading}
      error={isError ? t('checkConnection') : null}
      onRetry={() => {
        void refetch();
      }}
      selectionActive={selectionActive}
      selectedIds={selectedIds}
      onToggleSelect={(tx) => {
        if (tx.id) {
          toggleSingleTx(tx);
        }
      }}
      onSelectTransaction={handleSelectTransaction}
      onEditTransaction={handleEditTransaction}
      groupByDay={groupByDay}
      showAccountName={showAccountName}
      page={currentPage}
      totalPages={totalPages}
      totalCount={totalItems}
      onPageChange={setCurrentPage}
      emptyTitle={emptyTitle}
      emptyKind={emptyKind}
      emptyDescription={emptyDescription}
      emptyAction={emptyAction}
      bare={bare}
      airyOnPhones={airyOnPhones}
      accounts={accounts}
      dayAside={dayAside}
      listKey={shownListKey}
      isStale={isPlaceholderData}
      className={bare && groupByDay ? 'flex-1' : undefined}
    />
  );

  return (
    <div className={cn('relative flex flex-col gap-4', bare && groupByDay && 'flex-1')}>
      {isOfflineView ? (
        <p role="status" data-testid="offline-filtering" className="small text-ink-2">
          {t('offlineFiltering')}
        </p>
      ) : null}

      {showFilterSummary &&
      hasActiveFilters &&
      !isQueryLoading &&
      !isError &&
      transactions.length > 0 ? (
        <div
          aria-live="polite"
          className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-3 small text-ink-2"
        >
          <span className="tabular-nums">
            {totalItems === 1 ? '1 movimiento' : `${totalItems} movimientos`}
          </span>

          <div className="flex flex-wrap items-baseline gap-3">
            {filterSummary.currencies.map((entry) =>
              entry.net !== 0 ? (
                <Money
                  key={entry.currency}
                  value={entry.net}
                  currency={entry.currency}
                  size="small"
                  sign="auto"
                  tone={entry.net > 0 ? 'income' : 'expense'}
                />
              ) : (
                <Money
                  key={entry.currency}
                  value={entry.transfer}
                  currency={entry.currency}
                  size="small"
                  sign="none"
                  tone="muted"
                />
              ),
            )}
          </div>
        </div>
      ) : null}

      {typeof fixedLimit === 'number' ? (
        <TransactionTable
          transactions={transactions.slice(0, fixedLimit)}
          activeAccountId={activeAccountId}
          isLoading={isQueryLoading}
          error={isError ? t('checkConnection') : null}
          onRetry={() => {
            void refetch();
          }}
          selectable={false}
          selectedIds={selectedIds}
          onSelectTransaction={handleSelectTransaction}
          showAccountName={showAccountName}
          page={1}
          totalPages={1}
          totalCount={Math.min(totalItems, fixedLimit)}
          emptyTitle={emptyTitle}
          emptyKind={emptyKind}
          emptyDescription={emptyDescription}
          emptyAction={emptyAction}
          bare={bare}
          airyOnPhones={airyOnPhones}
          accounts={accounts}
          dayAside={dayAside}
          listKey={shownListKey}
          isStale={isPlaceholderData}
        />
      ) : typeof compactMobileLimit === 'number' ? (
        <>
          <div className="hidden md:block">{fullTable}</div>
          <div className="md:hidden">
            <TransactionTable
              transactions={transactions.slice(0, compactMobileLimit)}
              activeAccountId={activeAccountId}
              isLoading={isQueryLoading}
              error={isError ? t('checkConnection') : null}
              onRetry={() => {
                void refetch();
              }}
              selectable={false}
              selectedIds={selectedIds}
              onSelectTransaction={handleSelectTransaction}
              page={1}
              totalPages={1}
              totalCount={Math.min(totalItems, compactMobileLimit)}
              emptyTitle={emptyTitle}
              emptyKind={emptyKind}
              emptyDescription={emptyDescription}
              emptyAction={emptyAction}
              bare={bare}
              airyOnPhones={airyOnPhones}
              accounts={accounts}
              dayAside={dayAside}
              listKey={shownListKey}
              isStale={isPlaceholderData}
            />
          </div>
        </>
      ) : (
        fullTable
      )}

      {selectionActive ? (
        <div
          role="region"
          aria-label={t('selection.region')}
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6 left-1/2 -translate-x-1/2 z-sticky flex items-center gap-3 rounded-panel border border-line-strong bg-surface-raised px-4 py-2.5 shadow-overlay max-w-[calc(100vw-24px)]"
        >
          <span className="inline-flex items-center rounded-chip bg-surface-sunk px-2.5 py-1 label text-ink shrink-0">
            {t('items', { count: selectionSummary.count })}
          </span>

          <div className="flex flex-wrap items-baseline gap-3 border-l border-line pl-3">
            {selectionSummary.currencies.map((entry) =>
              entry.net !== 0 ? (
                <Money
                  key={entry.currency}
                  value={entry.net}
                  currency={entry.currency}
                  size="amount"
                  sign="auto"
                  tone={entry.net > 0 ? 'income' : 'expense'}
                />
              ) : (
                <Money
                  key={entry.currency}
                  value={entry.transfer}
                  currency={entry.currency}
                  size="amount"
                  sign="none"
                  tone="muted"
                />
              ),
            )}
          </div>

          {selectableVisible.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleToggleAllVisible}
              className="shrink-0"
            >
              {allVisibleSelected ? t('selection.none') : t('selection.all')}
            </Button>
          ) : null}

          <IconButton
            size="sm"
            variant="ghost"
            aria-label={t('selection.clear')}
            onClick={clearSelection}
          >
            <X size={16} strokeWidth={2} />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}
