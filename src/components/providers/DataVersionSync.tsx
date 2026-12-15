'use client';

import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { transactionKeys } from '@/lib/transaction-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import { scheduleKeys } from '@/lib/schedule-keys';
import { ingestionKeys } from '@/lib/ingestion-keys';
import { DATA_VERSION_POLL_MS, dataVersionKeys, versionMoved } from '@/lib/data-version';

/**
 * Keeps the cached accounts, movements, metrics and bank emails in step with changes the app did not make
 * itself (bank emails, another device). Asks for one timestamp on mount, on focus and every
 * minute while the tab is visible; refetches the money data only when it moved. Renders nothing.
 */
export function DataVersionSync() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: dataVersionKeys.version,
    queryFn: async (): Promise<string | null> => {
      const { data: version, error } = await getSupabaseBrowserClient().rpc('my_data_version');
      if (error) throw new Error(error.message);
      return version ?? null;
    },
    staleTime: 0,
    refetchInterval: DATA_VERSION_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnMount: true,
    // Offline there is nothing new to learn; the cached data stays as it is.
    networkMode: 'online',
    retry: 1,
  });

  const lastSeen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (data === undefined) return;
    if (versionMoved(lastSeen.current, data)) {
      queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      queryClient.invalidateQueries({ queryKey: dataVersionKeys.accounts });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
      // Bank emails move the version too (an email that records nothing, like Gmail's forwarding
      // confirmation, included): the forwarding status, the inbox and its badge follow.
      queryClient.invalidateQueries({ queryKey: ingestionKeys.all });
      // The 06:05 engine and confirmations from another device move scheduled dates too.
      queryClient.invalidateQueries({ queryKey: scheduleKeys.all });
    }
    lastSeen.current = data;
  }, [data, queryClient]);

  return null;
}
