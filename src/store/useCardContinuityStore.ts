import { create } from 'zustand';
import { DRAIN_SECONDS, nextLiquidMaterial, type LiquidMaterial } from '@/lib/card-liquid';
import { SHEET_MOTION_MS } from '@/components/organisms/sheet-motion';

/** The sheet goes down first; then the card empties in front of the person. */
export const ARCHIVE_DRAIN_DELAY_MS = SHEET_MOTION_MS + 50;
/** From the tap on «Archivar» until the card leaves the carousel. */
export const ARCHIVE_LEAVE_MS = ARCHIVE_DRAIN_DELAY_MS + Math.round(DRAIN_SECONDS * 1000);

let archiveTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Which card takes part in the Inicio ↔ Cuentas card transition (SharedCard).
 *
 * - openingAccountId: the card the user just tapped on Inicio to open it. Only
 *   that card is named on Inicio, so arriving at Cuentas from the menu or search
 *   does not make a card fly.
 * - focusedAccountId: the card in hand in Cuentas. On the way back, Inicio starts
 *   on it and names it, so it returns to its place however the user leaves.
 * - born: the account just created. The carousel on screen brings its card to the
 *   front and fills it with its colour; one mounted later shows it as any other.
 * - archiving: the account just archived from its editor. Its card stays in place (the account list
 *   is refreshed only when the mark ends), empties once the sheet is gone, and then leaves (M12).
 */
interface CardContinuityState {
  openingAccountId: string | null;
  focusedAccountId: string | null;
  born: { accountId: string; material: LiquidMaterial } | null;
  archiving: { accountId: string; material: LiquidMaterial } | null;
  markOpening: (accountId: string) => void;
  clearOpening: () => void;
  setFocused: (accountId: string | null) => void;
  markBorn: (accountId: string) => void;
  /** `done` refreshes the account list, so the card leaves; it runs once the card has emptied. */
  markArchiving: (accountId: string, done: () => void) => void;
  /** Ends the mark at once without `done` (an undo is under way and refreshes by itself). */
  clearArchiving: (accountId: string) => void;
}

export const useCardContinuityStore = create<CardContinuityState>((set) => ({
  openingAccountId: null,
  focusedAccountId: null,
  born: null,
  archiving: null,
  markOpening: (accountId) => set({ openingAccountId: accountId }),
  clearOpening: () => set({ openingAccountId: null }),
  setFocused: (accountId) => set({ focusedAccountId: accountId }),
  markBorn: (accountId) => set({ born: { accountId, material: nextLiquidMaterial() } }),
  markArchiving: (accountId, done) => {
    clearTimeout(archiveTimer);
    set({ archiving: { accountId, material: nextLiquidMaterial() } });
    // In the store, not in a component: the editor is gone by then, and the carousel may be too.
    archiveTimer = setTimeout(() => {
      set({ archiving: null });
      done();
    }, ARCHIVE_LEAVE_MS);
  },
  clearArchiving: (accountId) =>
    set((state) => {
      if (state.archiving?.accountId !== accountId) return state;
      clearTimeout(archiveTimer);
      return { archiving: null };
    }),
}));
