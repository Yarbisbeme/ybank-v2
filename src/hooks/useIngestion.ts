'use client';

import { useQuery } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { ingestionKeys } from '@/lib/ingestion-keys';

/** The person's forwarding alias; my_ingestion_address() creates it the first time. */
export function useIngestionAddress() {
  return useQuery({
    queryKey: ingestionKeys.address,
    staleTime: Infinity,
    queryFn: async (): Promise<string> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('my_ingestion_address');
      if (error) throw new Error(error.message);
      return data as string;
    },
  });
}

/** Latest arrivals (only when and why): enough to tell whether the forwarding works. */
export function useIngestionArrivals() {
  return useQuery({
    queryKey: ingestionKeys.arrivals,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from('inbound_emails')
        .select('received_at, reason')
        .order('received_at', { ascending: false })
        .limit(20);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
