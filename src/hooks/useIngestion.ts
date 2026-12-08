'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { ingestionKeys } from '@/lib/ingestion-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import { PENDING_REVIEW_STATUSES, type ReviewRow } from '@/lib/review-queue';
import { confirmInboundEmail } from '@/lib/actions/transactions';
import { dbErrorText } from '@/shared/supabase/errors';
import { useErrorText } from '@/i18n/use-error-text';
import { toInboundEmailBody, type InboundEmailBody } from '@/lib/inbound-email-body';

/** The person's forwarding alias; my_ingestion_address() creates it the first time. */
export function useIngestionAddress() {
  return useQuery({
    queryKey: ingestionKeys.address,
    staleTime: Infinity,
    queryFn: async (): Promise<string> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('my_ingestion_address');
      if (error) throw new Error(dbErrorText(error));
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
        // confirmation_url: Gmail's link to confirm the forwarding (doc 06 §3.3, backend #96).
        .select('received_at, reason, confirmation_url')
        .order('received_at', { ascending: false })
        .limit(20);
      if (error) throw new Error(dbErrorText(error));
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
        .select('id, status, reason, reason_code, reason_params, subject, received_at, event')
        .in('status', [...PENDING_REVIEW_STATUSES])
        .order('received_at', { ascending: false });
      if (error) throw new Error(dbErrorText(error));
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
      if (error) throw new Error(dbErrorText(error));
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

/**
 * retry_inbound_email: after reactivating or creating the account an email names, it goes back to
 * the queue and leaves the Buzón; the worker reads it again within a minute and records it, so the
 * movements are refreshed once more after that.
 */
export function useRetryInboundEmail() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAfterReview();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (emailId: string) => {
      const { error } = await getSupabaseBrowserClient().rpc('retry_inbound_email', { p_email_id: emailId });
      if (error) throw dbError(error);
    },
    onSettled: () => {
      invalidate();
      for (const delay of [15_000, 60_000]) {
        setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: ['transactions'] });
          void queryClient.invalidateQueries({ queryKey: ['accounts'] });
          void queryClient.invalidateQueries({ queryKey: metricsKeys.all });
          void queryClient.invalidateQueries({ queryKey: ingestionKeys.all });
        }, delay);
      }
    },
  });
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

/**
 * The visible text of one bank email ("Ver correo", doc 06 §3.3), read only while it is open.
 * Never written to IndexedDB (see ingestionKeys.emailBody) and dropped from memory soon after.
 */
export function useInboundEmailBody(emailId: string | null) {
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: ingestionKeys.emailBody(emailId ?? ''),
    enabled: Boolean(emailId),
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async (): Promise<InboundEmailBody> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('inbound_email_body', {
        p_email_id: emailId as string,
      });
      if (error) throw dbError(error);
      return toInboundEmailBody(data);
    },
  });
}

/**
 * Adds the last 4 digits of another card for an account (doc 06 §5.4). Returns how many pending
 * emails match them; those stay in the inbox (each is confirmed on its own), now suggesting the account.
 */
export function useAddAccountDigits() {
  const invalidate = useInvalidateAfterReview();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async ({ accountId, last4 }: { accountId: string; last4: string }): Promise<number> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('add_account_digits', {
        p_account_id: accountId,
        p_last4: last4,
      });
      if (error) throw dbError(error);
      return Number(data) || 0;
    },
    onSettled: invalidate,
  });
}

/** Removing digits never touches balances: future emails with them just won't match. */
export function useRemoveAccountDigits() {
  const queryClient = useQueryClient();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async ({ accountId, last4 }: { accountId: string; last4: string }) => {
      const { error } = await getSupabaseBrowserClient()
        .from('account_digit_aliases')
        .delete()
        .eq('account_id', accountId)
        .eq('last4', last4);
      if (error) throw dbError(error);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ingestionKeys.digitAliases }),
  });
}

export function useConfirmOwnTransfer() {
  const invalidate = useInvalidateAfterReview();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (emailId: string): Promise<string> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('confirm_own_transfer', {
        p_email_id: emailId,
      });
      if (error) throw dbError(error);
      return data as string;
    },
    onSettled: invalidate,
  });
}

export function useDismissInboundEmail() {
  const invalidate = useInvalidateAfterReview({ keepPending: true });
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (emailId: string) => {
      const { error } = await getSupabaseBrowserClient().rpc('dismiss_inbound_email', { p_email_id: emailId });
      if (error) throw dbError(error);
    },
    onSettled: invalidate,
  });
}
