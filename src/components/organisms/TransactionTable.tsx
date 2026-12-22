'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { AlertTriangle, ChevronLeft, ChevronRight, Receipt } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { Button, IconButton, Skeleton, type CurrencyCode } from '@/components/atoms';
import { EmptyState } from '@/components/molecules';
import { MoveRow } from './MoveRow';
import type { MoveRowData } from './move-row';
import { cardMarkPattern, cardMarkStyle, markAccountFor, type CardMarkAccount } from './card-mark';
import {
  planListMotion,
  type ListMotionPlan,
  type ListSnapshot,
} from './list-motion';
import { dayGroup } from '@/components/Transactions/transactions-ledger';

/** How long a deleted row takes to fold away (the CSS keyframes follow this). */
const ROW_COLLAPSE_MS = 200;

const rowId = (tx: MoveRowData, index: number) =>
  tx.id ?? `${tx.date}-${index}`;

const sameSnapshot = (a: ListSnapshot, b: ListSnapshot) =>
  a.key === b.key && a.ready === b.ready && a.ids.join('|') === b.ids.join('|');

interface ExitingRow {
  id: string;
  index: number;
  tx: MoveRowData;
}

interface ListMotionState {
  snapshot: ListSnapshot;
  rows: MoveRowData[];
  plan: ListMotionPlan;
  exiting: ExitingRow[];
  /** React key per row id: an optimistic row keeps its key once it gets its real id. */
  keys: Map<string, string>;
}

export interface TransactionTableProps {
  transactions: MoveRowData[];
  activeAccountId?: string | null;
  currency?: CurrencyCode;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onSelectTransaction?: (tx: MoveRowData) => void;
  onEditTransaction?: (tx: MoveRowData) => void;
  selectable?: boolean;
  selectionActive?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (tx: MoveRowData) => void;
  groupByDay?: boolean;
  showAccountName?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  /** Which empty case this is, exposed as data-kind for tests that must not read the copy. */
  emptyKind?: string;
  emptyAction?: React.ReactNode;
  page?: number;
  totalPages?: number;
  totalCount?: number;
  onPageChange?: (page: number) => void;
  bare?: boolean;
  /** Phones: rows parted by space, with no lines (Inicio, 2026-12-20). */
  airyOnPhones?: boolean;
  /** The person's accounts: each row's card mark is painted like its card. */
  accounts?: readonly CardMarkAccount[];
  /** Grouped by day: what each day's header shows on its right (Movimientos: what went out). */
  dayAside?: (dateKey: string) => ReactNode;
  className?: string;
  /**
   * Identifies the query the shown rows answer (filters + page). A new key means
   * new results and staggers them in; omit it and the list never animates.
   */
  listKey?: string;
  /** The rows are the previous query's while the next one loads: dim them. */
  isStale?: boolean;
  /**
   * Rows that open today's group, above its movements (the scheduled dates waiting for the
   * person). Only with groupByDay; when there is no movement today, today's group holds them alone.
   */
  todayLead?: React.ReactNode;
}

/** Flat or day-grouped list of MoveRow items with explicit loading, error, empty, and pagination states. */
export function TransactionTable({
  transactions,
  activeAccountId,
  currency,
  isLoading = false,
  error = null,
  onRetry,
  onSelectTransaction,
  onEditTransaction,
  selectable = false,
  selectionActive = false,
  selectedIds,
  onToggleSelect,
  groupByDay = false,
  showAccountName = false,
  emptyTitle,
  emptyDescription,
  emptyKind,
  emptyAction,
  page = 1,
  totalPages = 1,
  totalCount,
  onPageChange,
  bare = false,
  airyOnPhones = false,
  accounts = [],
  dayAside,
  className,
  listKey,
  isStale = false,
  todayLead,
}: TransactionTableProps) {
  const t = useTranslations('movements');
  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const dayLabel = (isoDate: string) => {
    const group = dayGroup(isoDate);
    if (group.key === 'today') return tc('today');
    if (group.key === 'yesterday') return tc('yesterday');
    return shortDate(group.isoDate, locale, { withYear: !group.sameYear });
  };
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const snapshot: ListSnapshot = {
    key: listKey ?? '',
    ids: transactions.map(rowId),
    ready: !isLoading && !error && listKey !== undefined,
  };
  const [motion, setMotion] = useState<ListMotionState>(() => ({
    snapshot,
    rows: transactions,
    plan: planListMotion(null, snapshot),
    exiting: [],
    keys: new Map(),
  }));

  // Adjusting state during render (not in an effect) so a changed list paints
  // its first frame already with its animation classes.
  if (!sameSnapshot(motion.snapshot, snapshot)) {
    const plan = planListMotion(motion.snapshot, snapshot);
    const prevById = new Map(motion.rows.map((tx, i) => [rowId(tx, i), tx]));
    const leaving = reduceMotion
      ? []
      : plan.exiting.flatMap(({ id, index }) => {
          const tx = prevById.get(id);
          return tx ? [{ id, index, tx }] : [];
        });
    const replacedBy = new Map(plan.replaced.map(({ from, to }) => [to, from]));
    const keys = new Map<string, string>();
    for (const id of snapshot.ids) {
      const previousId = replacedBy.get(id) ?? id;
      keys.set(id, motion.keys.get(previousId) ?? previousId);
    }
    setMotion({
      snapshot,
      rows: transactions,
      plan,
      exiting: [...motion.exiting.filter((e) => !snapshot.ids.includes(e.id)), ...leaving],
      keys,
    });
  }

  // Folded rows are dropped on a timer, not on animationend: a table hidden with
  // display:none (the mobile list on desktop, and vice versa) never runs the
  // animation, and its ghost rows would otherwise stay forever.
  const exitingIds = motion.exiting.map((e) => e.id).join('|');
  useEffect(() => {
    if (!exitingIds) {
      return;
    }
    const done = new Set(exitingIds.split('|'));
    const timer = window.setTimeout(() => {
      setMotion((m) => ({ ...m, exiting: m.exiting.filter((e) => !done.has(e.id)) }));
    }, ROW_COLLAPSE_MS);
    return () => window.clearTimeout(timer);
  }, [exitingIds]);

  if (isLoading) {
    return (
      <div
        className={cn(
          bare
            ? 'flex flex-col gap-3 py-2'
            : 'rounded-panel border border-line bg-surface p-4 flex flex-col gap-3',
          className,
        )}
      >
        <Skeleton variant="tile" label={t('loading')} />
        <Skeleton variant="tile" />
        <Skeleton variant="tile" />
        <Skeleton variant="tile" />
        <Skeleton variant="tile" />
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={cn(
          bare ? 'py-2' : 'rounded-panel border border-line bg-surface',
          className,
        )}
      >
        <EmptyState
          tone="error"
          icon={<AlertTriangle size={24} strokeWidth={2} />}
          title={t('loadError')}
          description={error}
          action={
            onRetry ? (
              <Button variant="secondary" onClick={onRetry}>
                {tc('retry')}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  // Current rows, plus deleted ones kept at their previous position while they fold.
  type DisplayRow =
    | { exiting: false; id: string; tx: MoveRowData }
    | { exiting: true; id: string; tx: MoveRowData };
  const displayRows: DisplayRow[] = transactions.map((tx, index) => ({
    exiting: false,
    id: rowId(tx, index),
    tx,
  }));
  for (const leaving of [...motion.exiting].sort((a, b) => a.index - b.index)) {
    const at = Math.min(leaving.index, displayRows.length);
    displayRows.splice(at, 0, { exiting: true, id: leaving.id, tx: leaving.tx });
  }

  const leadsToday = groupByDay && Boolean(todayLead);

  if (transactions.length === 0 && !leadsToday) {
    return (
      <div
        data-testid="movements-empty"
        data-kind={emptyKind}
        className={cn(
          bare ? 'py-2' : 'rounded-panel border border-line bg-surface',
          className,
        )}
      >
        <EmptyState
          icon={<Receipt size={24} strokeWidth={2} />}
          title={emptyTitle ?? t('empty.title')}
          description={emptyDescription ?? t('empty.body')}
          action={emptyAction}
        />
      </div>
    );
  }

  // In one account's list, a row carries a mark only where another account takes part, and that
  // account's seña (Cuentas critique point 6, 2026-12-21).
  const markProps = (tx: DisplayRow['tx']) => {
    const markId = markAccountFor(tx, activeAccountId, accounts);
    return markId
      ? { cardMark: cardMarkStyle(markId, accounts), cardPattern: cardMarkPattern(markId, accounts) }
      : { markHidden: true };
  };

  const renderRow = (row: DisplayRow) => {
    if (row.exiting) {
      return (
        <div
          key={`exit-${row.id}`}
          className="y2-row-collapse"
          style={{ animationDuration: `${ROW_COLLAPSE_MS}ms` }}
          aria-hidden
        >
          <div>
            <MoveRow
              transaction={row.tx}
              {...markProps(row.tx)}
              activeAccountId={activeAccountId}
              currency={currency}
              showAccountName={showAccountName}
              hideDateInSubtitle={groupByDay}
              bare={bare}
              airyOnPhones={airyOnPhones}
            />
          </div>
        </div>
      );
    }

    const { tx, id } = row;
    const isSelected = Boolean(tx.id && selectedIds?.has(tx.id));
    const rowMotion = motion.plan.rows.get(id);

    return (
      <div
        // Keyed by query too: rows shared by the old and new results would
        // otherwise keep their element and never replay their entrance.
        key={`${motion.snapshot.key}|${motion.keys.get(id) ?? id}`}
        className={cn(
          rowMotion?.kind === 'enter' && 'y2-row-enter',
          rowMotion?.kind === 'highlight' && 'y2-row-highlight',
        )}
        style={
          rowMotion?.kind === 'enter'
            ? { animationDelay: `${rowMotion.delayMs}ms` }
            : undefined
        }
      >
        <MoveRow
          transaction={tx}
          {...markProps(tx)}
          activeAccountId={activeAccountId}
          currency={currency}
          selectable={selectable}
          selectionActive={selectionActive}
          selected={isSelected}
          showAccountName={showAccountName}
          hideDateInSubtitle={groupByDay}
          bare={bare}
          airyOnPhones={airyOnPhones}
          onToggleSelect={
            onToggleSelect ? () => onToggleSelect(tx) : undefined
          }
          onSelect={
            onSelectTransaction ? () => onSelectTransaction(tx) : undefined
          }
          onEdit={
            onEditTransaction ? () => onEditTransaction(tx) : undefined
          }
        />
      </div>
    );
  };

  const paginationFooter =
    onPageChange && totalPages > 1 ? (
      <div
        className={cn(
          'flex items-center justify-between gap-3',
          bare && groupByDay ? cn('pt-4 border-t border-line', airyOnPhones && 'max-md:border-t-0') : 'px-4 py-3',
          !groupByDay && 'border-t border-line',
        )}
      >
        {/* Phone (owner, 2026-12-01): arrows at the edges, bottom-anchored on flat ledger. */}
        <IconButton
          variant="surface"
          size="lg"
          aria-label={t('previousPage')}
          data-testid="pagination-previous-arrow"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="md:hidden"
        >
          <ChevronLeft size={18} strokeWidth={2} />
        </IconButton>

        <span
          aria-live="polite"
          data-testid="pagination-status"
          data-page={page}
          data-pages={totalPages}
          // M7: the phone shows the same page and total as the desk, between the arrows, so
          // nobody has to page through to learn how many movements the filter found.
          className="min-w-0 text-center md:text-left small text-ink-2 tabular-nums"
        >
          {typeof totalCount === 'number'
            ? t('pageTotal', { page, total: totalPages, count: totalCount })
            : t('page', { page, total: totalPages })}
        </span>

        <IconButton
          variant="surface"
          size="lg"
          aria-label={t('nextPage')}
          data-testid="pagination-next-arrow"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="md:hidden"
        >
          <ChevronRight size={18} strokeWidth={2} />
        </IconButton>

        <div className="hidden md:flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            leftIcon={<ChevronLeft size={14} strokeWidth={2} />}
            onClick={() => onPageChange(page - 1)}
          >
            {t('previous')}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= totalPages}
            rightIcon={<ChevronRight size={14} strokeWidth={2} />}
            onClick={() => onPageChange(page + 1)}
          >
            {t('next')}
          </Button>
        </div>
      </div>
    ) : null;

  if (groupByDay) {
    const groups: { dateKey: string; label: string; rows: DisplayRow[] }[] =
      [];
    const byDate = new Map<string, DisplayRow[]>();
    for (const row of displayRows) {
      const dateKey = row.tx.date.split('T')[0];
      let bucket = byDate.get(dateKey);
      if (!bucket) {
        bucket = [];
        byDate.set(dateKey, bucket);
        groups.push({
          dateKey,
          label: dayLabel(dateKey),
          rows: bucket,
        });
      }
      bucket.push(row);
    }
    const todayIndex = groups.findIndex((g) => dayGroup(g.dateKey).key === 'today');
    if (leadsToday && todayIndex === -1) {
      groups.unshift({ dateKey: 'today', label: tc('today'), rows: [] });
    }
    const leadOf = (group: { dateKey: string }) =>
      leadsToday && (group.dateKey === 'today' || dayGroup(group.dateKey).key === 'today') ? todayLead : null;

    if (bare) {
      return (
        <div className={cn('flex flex-1 flex-col gap-5', className)}>
          <div
            className={cn('flex flex-1 flex-col gap-4', airyOnPhones && 'max-md:gap-6', isStale && 'y2-list-stale')}
            aria-busy={isStale}
          >
            {groups.map((group) => (
              <section key={group.dateKey} aria-label={group.label} className="flex flex-col">
                <h2
                  data-testid="day-header"
                  className={cn(
                    'flex items-baseline justify-between gap-3 border-b border-line pb-2 small font-medium text-ink-2',
                    airyOnPhones && 'max-md:border-b-0 max-md:pb-1',
                  )}
                >
                  <span>{group.label}</span>
                  {dayAside?.(group.dateKey)}
                </h2>
                <div className="flex flex-col">
                  {leadOf(group)}
                  {group.rows.map(renderRow)}
                </div>
              </section>
            ))}
          </div>

          {paginationFooter ? <div className="mt-auto">{paginationFooter}</div> : null}
        </div>
      );
    }

    return (
      <div className={cn('flex flex-col gap-5', className)}>
        <div
          className={cn('flex flex-col gap-5', isStale && 'y2-list-stale')}
          aria-busy={isStale}
        >
          {groups.map((group) => (
            <div key={group.dateKey} className="flex flex-col gap-1.5">
              <h2 className="px-0.5 small font-medium text-ink-2">
                {group.label}
              </h2>
              <div className="rounded-panel border border-line bg-surface overflow-hidden">
                {leadOf(group)}
                {group.rows.map(renderRow)}
              </div>
            </div>
          ))}
        </div>

        {paginationFooter ? (
          <div className="rounded-panel border border-line bg-surface overflow-hidden">
            {paginationFooter}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        bare
          ? cn('border-t border-line', airyOnPhones && 'max-md:border-t-0')
          : 'rounded-panel border border-line bg-surface overflow-hidden',
        className,
      )}
    >
      <div className={cn(isStale && 'y2-list-stale')} aria-busy={isStale}>
        {displayRows.map(renderRow)}
      </div>

      {paginationFooter}
    </div>
  );
}
