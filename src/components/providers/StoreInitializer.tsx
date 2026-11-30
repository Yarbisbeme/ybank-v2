// StoreInitializer.tsx
'use client'

import { useYBankStore } from '@/store/useYBankStore';
import { useRef, useEffect } from 'react';
import type { CurrencyCode } from '@/types';

interface StoreInitializerProps {
  primaryAccountId: string | null;
  institutionId: string | null;
  /** The profile's main currency: it wins over the copy cached in this browser. */
  currencyPreference: CurrencyCode | null;
}

export default function StoreInitializer({ primaryAccountId, institutionId, currencyPreference }: StoreInitializerProps) {
  const initialized = useRef(false);

  if (!initialized.current) {
    if (primaryAccountId !== null) {
      useYBankStore.setState({ preferredAccountId: primaryAccountId });
    }
    if (currencyPreference) {
      useYBankStore.setState({ currency: currencyPreference });
    }
    initialized.current = true;
  }

  useEffect(() => {
    if (institutionId) {
       useYBankStore.getState().updateRateContext(institutionId);
    }
  }, [institutionId]);

  return null;
}