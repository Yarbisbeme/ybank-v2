import { create } from 'zustand';
import type { UpcomingRow } from '@/lib/schedules';

interface DueState {
  /** Dates confirmed on this visit: their row stays in place, in ink, until the person leaves. */
  confirmed: Record<string, { transactionId: string; row: UpcomingRow }>;
  /** Dates skipped on this visit: their row closes at once, before the list refreshes. */
  skipped: Record<string, true>;
  /** Dates brought back by «Deshacer»: their row opens its height again. */
  returning: Record<string, true>;
  confirm: (row: UpcomingRow, transactionId: string) => void;
  unconfirm: (occurrenceId: string) => void;
  skip: (occurrenceId: string) => void;
  unskip: (occurrenceId: string) => void;
  reset: () => void;
}

const without = <T,>(map: Record<string, T>, key: string) => {
  const next = { ...map };
  delete next[key];
  return next;
};

/** What the person did to «Por confirmar» on this visit to Movimientos (cleared on leaving). */
export const useDueStore = create<DueState>((set) => ({
  confirmed: {},
  skipped: {},
  returning: {},
  confirm: (row, transactionId) =>
    set((s) => ({ confirmed: { ...s.confirmed, [row.occurrence_id!]: { transactionId, row } } })),
  unconfirm: (id) => set((s) => ({ confirmed: without(s.confirmed, id) })),
  skip: (id) => set((s) => ({ skipped: { ...s.skipped, [id]: true } })),
  unskip: (id) => set((s) => ({ skipped: without(s.skipped, id), returning: { ...s.returning, [id]: true } })),
  reset: () => set({ confirmed: {}, skipped: {}, returning: {} }),
}));
