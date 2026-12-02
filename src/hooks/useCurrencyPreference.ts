'use client';

import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { useYBankStore } from '@/store/useYBankStore';
import { useUpdateProfile } from '@/hooks/useCatalogs';
import type { CurrencyCode } from '@/types';

/**
 * The person's main currency: one preference, saved in the profile (owner's decision,
 * 2026-11-30). Inicio's DOP | USD switch and Ajustes → Moneda change the same value, so every
 * device agrees. The store keeps a local copy (read on load by StoreInitializer from the
 * profile) so screens do not wait for the network.
 */
export function useCurrencyPreference() {
  const currency = useYBankStore((s) => s.currency);
  const setStoreCurrency = useYBankStore((s) => s.setCurrency);
  const { mutate: updateProfile, isPending } = useUpdateProfile();
  const t = useTranslations('prefs');

  const setCurrency = (next: CurrencyCode, options?: { onSuccess?: () => void }) => {
    if (next === currency) return;
    const previous = currency;
    setStoreCurrency(next);
    updateProfile(
      { currency_preference: next },
      {
        onSuccess: options?.onSuccess,
        onError: (error) => {
          // The preference did not change: go back so the screen does not lie about it.
          setStoreCurrency(previous);
          toast.error(t('toasts.currencyError', { message: error.message }));
        },
      },
    );
  };

  return { currency, setCurrency, isSaving: isPending };
}
