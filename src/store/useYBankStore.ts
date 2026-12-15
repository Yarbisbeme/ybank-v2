// store/useYBankStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { fetchRateQuote } from '@/lib/queries/reads';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { YBankStore, Operation } from '@/types';

/** The bank whose rate is being asked for right now: two screens asking at once ask once. */
let rateRequestFor: string | null = null;

/**
 * What survives a relaunch: the main currency, the focus account and the last good rate (with its
 * date). Keeping the rate lets Inicio open with the total it showed last time instead of "Falta
 * tasa" while the new one loads; the rate is refreshed on every launch.
 */
export function persistedYBankState(state: YBankStore) {
  return {
    currency: state.currency,
    preferredAccountId: state.preferredAccountId,
    preferredRate: state.preferredRate,
  };
}

export const useYBankStore = create<YBankStore>()(
  persist(
    (set) => ({
      currency: 'DOP',
      preferredAccountId: null,
      preferredRate: null,
      isCalculatingRate: false,
      rateUnavailable: false,

      setCurrency: (currency) => set({ currency }),

      updateRateContext: async (institutionId: string) => {
        // While accounts load there is no institution yet: nothing to ask.
        if (!institutionId || typeof institutionId !== 'string') {
          return;
        }
        if (rateRequestFor === institutionId) {
          return;
        }

        rateRequestFor = institutionId;
        set({ isCalculatingRate: true });
        try {
          // Postgres computes the bank's rate (exchange_rate_quote). Null means no recent rate;
          // the last good one stays so the screens do not flicker.
          const rateData = await fetchRateQuote(getSupabaseBrowserClient(), institutionId, Operation.SELL);
          if (rateData) {
            set({ preferredRate: rateData, rateUnavailable: false });
          } else {
            set({ rateUnavailable: true });
          }
        } catch (error) {
          console.warn('Exchange rate unavailable:', error);
          set({ rateUnavailable: true });
        } finally {
          rateRequestFor = null;
          set({ isCalculatingRate: false });
        }
      },
    }),
    {
      name: 'ybank-zustand-storage',
      partialize: persistedYBankState,
    }
  )
);
