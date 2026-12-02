// store/useYBankStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { fetchRateQuote } from '@/lib/queries/reads';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { YBankStore, Operation } from '@/types';

export const useYBankStore = create<YBankStore>()(
  persist(
    (set) => ({
      currency: 'DOP',
      preferredAccountId: null,
      preferredRate: null,
      isCalculatingRate: false,

      setCurrency: (currency) => set({ currency }),

      updateRateContext: async (institutionId: string) => {
        // While accounts load there is no institution yet: nothing to ask.
        if (!institutionId || typeof institutionId !== 'string') {
          return;
        }

        set({ isCalculatingRate: true });
        try {
          // Postgres computes the bank's rate (exchange_rate_quote). Null means no recent rate;
          // the last good one stays so the screens do not flicker.
          const rateData = await fetchRateQuote(getSupabaseBrowserClient(), institutionId, Operation.SELL);
          if (rateData) {
            set({ preferredRate: rateData });
          }
        } catch (error) {
          console.warn('Exchange rate unavailable:', error);
        } finally {
          set({ isCalculatingRate: false }); 
        }
      },
    }),
    {
      name: 'ybank-zustand-storage', 
      partialize: (state) => ({ 
        currency: state.currency, 
        preferredAccountId: state.preferredAccountId 
      }),
    }
  )
);