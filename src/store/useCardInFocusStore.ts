import { create } from 'zustand';

/**
 * The card at the front of the carousel on screen (Inicio, or the account open in Cuentas), so a
 * new movement leaves it by default (owner 2026-12-09). Null when no carousel is on screen.
 * Separate from useCardContinuityStore, whose focus only drives the Inicio ↔ Cuentas transition.
 */
interface CardInFocusState {
  accountId: string | null;
  setAccountId: (accountId: string | null) => void;
}

export const useCardInFocusStore = create<CardInFocusState>((set) => ({
  accountId: null,
  setAccountId: (accountId) => set({ accountId }),
}));
