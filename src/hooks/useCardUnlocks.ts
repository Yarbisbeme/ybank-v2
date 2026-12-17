'use client';

import { useQuery } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { catalogKeys } from '@/lib/catalog-keys';
import { parseCardUnlocks, type CardUnlocks } from '@/lib/card-unlocks';
import { dbErrorText } from '@/shared/supabase/errors';

/**
 * What the person has earned for their cards (plan step 8). refresh_card_unlocks checks the
 * achievements, saves any new one and answers with all of them and the progress toward the rest.
 */
export function useCardUnlocks() {
  return useQuery({
    queryKey: catalogKeys.cardUnlocks,
    queryFn: async (): Promise<CardUnlocks> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('refresh_card_unlocks');
      if (error) throw new Error(dbErrorText(error));
      return parseCardUnlocks(data);
    },
    staleTime: 1000 * 60,
    enabled: typeof window !== 'undefined',
  });
}
