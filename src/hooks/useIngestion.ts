'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { ingestionKeys } from '@/lib/ingestion-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import { PENDING_REVIEW_STATUSES, type ReviewRow } from '@/lib/review-queue';
import { confirmInboundEmail } from '@/lib/actions/transactions';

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

/** Emails that need the person, newest first (RLS: only theirs; the raw email is not readable). */
export function usePendingReviews() {
  return useQuery({
    queryKey: ingestionKeys.pending,
    queryFn: async (): Promise<ReviewRow[]> => {
      const { data, error } = await getSupabaseBrowserClient()
        .from('inbound_emails')
        .select('id, status, reason, subject, received_at, event')
        .in('status', [...PENDING_REVIEW_STATUSES])
        .order('received_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as ReviewRow[];
    },
  });
}

/** Card digits learned or added per account, to suggest the account of an email. */
export function useDigitAliases() {
  return useQuery({
    queryKey: ingestionKeys.digitAliases,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from('account_digit_aliases')
        .select('account_id, last4, source, created_at')
        .order('created_at', { ascending: true });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

/**
 * A resolved email moves money (confirm) or leaves the queue (dismiss): refresh both. A dismissed
 * row collapses first, so the queue itself is refreshed by the caller when that ends.
 */
function useInvalidateAfterReview({ keepPending = false } = {}) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({
      queryKey: ingestionKeys.all,
      predicate: (q) => !keepPending || q.queryKey[1] !== ingestionKeys.pending[1],
    });
    queryClient.invalidateQueries({ queryKey: ['transactions'] });
    queryClient.invalidateQueries({ queryKey: ['accounts'] });
    queryClient.invalidateQueries({ queryKey: metricsKeys.all });
  };
}

export function useConfirmInboundEmail() {
  const invalidate = useInvalidateAfterReview();
  return useMutation({
    mutationFn: async ({ emailId, payload }: { emailId: string; payload: Record<string, unknown> }) => {
      const res = await confirmInboundEmail(emailId, payload);
      if (!res.success) throw new Error(res.error);
      return res;
    },
    onSettled: invalidate,
  });
}

export function useDismissInboundEmail() {
  const invalidate = useInvalidateAfterReview({ keepPending: true });
  return useMutation({
    mutationFn: async (emailId: string) => {
      const { error } = await getSupabaseBrowserClient().rpc('dismiss_inbound_email', { p_email_id: emailId });
      if (error) throw new Error(error.message);
    },
    onSettled: invalidate,
  });
}
