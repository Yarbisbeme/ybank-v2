'use client';

import { useEffect, useMemo, useState } from 'react';
import { useDueScheduled, useTodayRd } from '@/hooks/useSchedules';
import { dueNow, type UpcomingFilter, type UpcomingRow } from '@/lib/schedules';
import { useDueStore } from '@/store/useDueStore';

/** How long a row takes to close (y2-row-collapse). */
export const DUE_COLLAPSE_MS = 200;

export interface DueRowView {
  row: UpcomingRow;
  /** none: as loaded. highlight: just confirmed. collapse: leaving. enter: back from «Deshacer». */
  motion: 'none' | 'highlight' | 'collapse' | 'enter';
  recorded: boolean;
}

/** One empty list for every render: a fresh [] each time would look like new rows below. */
const NO_ROWS: UpcomingRow[] = [];

const idOf = (row: UpcomingRow) => row.occurrence_id ?? `${row.schedule_id}|${row.due_date}`;
const order = (a: UpcomingRow, b: UpcomingRow) =>
  a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : idOf(a) < idOf(b) ? -1 : 1;

/**
 * «Por confirmar» at the top of Hoy. Rows keep their place: a confirmed one stays where it was in
 * ink until the person leaves Movimientos (its movement is held back from the list meanwhile), and
 * one that goes away closes its height instead of vanishing.
 */
export function useDueRows(
  filter: Partial<UpcomingFilter> & { startDate?: string | null },
  enabled = true,
) {
  const today = useTodayRd();
  const { data = NO_ROWS, isFetched } = useDueScheduled(today, enabled);
  const confirmed = useDueStore((s) => s.confirmed);
  const skipped = useDueStore((s) => s.skipped);
  const returning = useDueStore((s) => s.returning);

  // Leaving Movimientos forgets what was done here: next time each movement sits in its own day.
  useEffect(() => {
    if (!enabled) return;
    return () => useDueStore.getState().reset();
  }, [enabled]);

  const filterKey = JSON.stringify(filter);
  const live = useMemo(() => {
    if (!enabled) return NO_ROWS;
    const pending = dueNow(data, today, filter).filter((r) => !skipped[idOf(r)]);
    const ids = new Set(pending.map(idOf));
    const kept = dueNow(
      Object.values(confirmed).map((c) => ({ ...c.row, status: 'pending' as const })),
      today,
      filter,
    ).filter((r) => !ids.has(idOf(r)));
    return [...pending, ...kept].sort(order);
    // filterKey stands for filter (a new object each render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, today, filterKey, confirmed, skipped, enabled]);

  // Rows that left since the last render close their height (never on a filter change). This
  // compares by reference, so `live` must stay the same array while nothing changed: with a fresh
  // [] each render (no data yet, or Hoy not shown, as on Inicio and Cuentas) every re-render set
  // state again and React stopped the page with «Too many re-renders».
  const [seen, setSeen] = useState({ rows: live, filterKey, leaving: [] as UpcomingRow[] });
  if (seen.rows !== live || seen.filterKey !== filterKey) {
    const ids = new Set(live.map(idOf));
    const gone = seen.filterKey === filterKey ? seen.rows.filter((r) => !ids.has(idOf(r))) : [];
    setSeen({ rows: live, filterKey, leaving: [...seen.leaving.filter((r) => !ids.has(idOf(r))), ...gone] });
  }
  const leavingKey = seen.leaving.map(idOf).join(',');
  useEffect(() => {
    if (!leavingKey) return;
    const timer = window.setTimeout(
      () => setSeen((s) => ({ ...s, leaving: [] })),
      DUE_COLLAPSE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [leavingKey]);

  const rows: DueRowView[] = [
    ...live.map((row) => {
      const id = idOf(row);
      const done = confirmed[id];
      return {
        row,
        recorded: Boolean(done),
        motion: done ? 'highlight' : returning[id] ? 'enter' : 'none',
      } satisfies DueRowView;
    }),
    ...seen.leaving.map((row) => ({ row, recorded: Boolean(confirmed[idOf(row)]), motion: 'collapse' }) satisfies DueRowView),
  ].sort((a, b) => order(a.row, b.row));

  const hiddenTransactionIds = useMemo(
    () => new Set(Object.values(confirmed).map((c) => c.transactionId)),
    [confirmed],
  );

  return { rows, ready: isFetched, hiddenTransactionIds, today };
}
