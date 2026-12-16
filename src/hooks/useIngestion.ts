'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { ingestionKeys } from '@/lib/ingestion-keys';
import { transactionKeys } from '@/lib/transaction-keys';
import { accountKeys } from '@/lib/account-keys';
import { dropPendingReview, restorePendingReviews } from '@/lib/pending-queue';
import type { InboxMatch } from '@/lib/inbox-matches';
import { useInboxStore } from '@/store/useInboxStore';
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
        // Not read yet: a queued Gmail confirmation has no reason and would read as a bank email.
        .neq('status', 'queued')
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
        .select('id, status, reason, reason_code, reason_params, subject, received_at, event, bank_id')
        .in('status', [...PENDING_REVIEW_STATUSES])
        .order('received_at', { ascending: false });
      if (error) throw new Error(dbErrorText(error));
      return (data ?? []) as ReviewRow[];
    },
    // The copy on the device is for offline only: one saved just before an answer brought the
    // answered email back after a reload, and it counted as fresh for an hour.
    refetchOnMount: 'always',
  });
}

/** Card digits per account (account_digit_aliases): each account's debit card, learned digits and history. */
export function useDigitAliases() {
  return useQuery({
    queryKey: ingestionKeys.digitAliases,
    queryFn: async () => {
      const { data, error } = await getSupabaseBrowserClient()
        .from('account_digit_aliases')
        .select('account_id, last4, source, is_current, network, expiry_date, created_at')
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
    queryClient.invalidateQueries({ queryKey: transactionKeys.all });
    queryClient.invalidateQueries({ queryKey: accountKeys.all });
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
          void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
          void queryClient.invalidateQueries({ queryKey: accountKeys.all });
          void queryClient.invalidateQueries({ queryKey: metricsKeys.all });
          void queryClient.invalidateQueries({ queryKey: ingestionKeys.all });
        }, delay);
      }
    },
  });
}

export function useConfirmInboundEmail() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAfterReview();
  return useMutation({
    mutationFn: async ({ emailId, payload }: { emailId: string; payload: Record<string, unknown> }) => {
      const another = useInboxStore.getState().another[emailId] === true;
      const res = await confirmInboundEmail(emailId, payload, !another);
      if (!res.success) throw Object.assign(new Error(res.error), { code: res.errorKey });
      return res;
    },
    // Before the form closes and the Buzón comes back: the saved email must already be gone,
    // so the Buzón opens on the next one and not on the one just recorded.
    onSuccess: (_res, { emailId }) => dropPendingReview(queryClient, emailId),
    onSettled: invalidate,
  });
}

/** The bank email behind a recorded movement, for its receipt; null when there is none. */
export function useMovementEmailId(transactionId: string | null) {
  return useQuery({
    queryKey: ingestionKeys.ofMovement(transactionId ?? ''),
    enabled: transactionId !== null,
    queryFn: async (): Promise<string | null> => {
      // An own transfer can have two (what left, what arrived): the first one that came.
      const { data, error } = await getSupabaseBrowserClient()
        .from('inbound_emails')
        .select('id')
        .eq('transaction_id', transactionId!)
        .order('received_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(dbErrorText(error));
      return data?.id ?? null;
    },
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
 * Saves the debit card of a savings or checking account (save_account_card): adds it, updates its
 * network and expiry, or replaces it (other digits: the old card becomes history). Returns how many
 * pending emails match the digits; they stay in the inbox, now suggesting the account.
 */
export function useSaveAccountCard() {
  const invalidate = useInvalidateAfterReview();
  const refetchDigitAliases = useRefetchDigitAliases();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async ({
      accountId,
      last4,
      network,
      expiry,
    }: {
      accountId: string;
      last4: string;
      network: 'visa' | 'mastercard' | null;
      expiry: string | null;
    }): Promise<number> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('save_account_card', {
        p_account_id: accountId,
        p_last4: last4,
        ...(network ? { p_network: network } : {}),
        ...(expiry ? { p_expiry_date: expiry } : {}),
      });
      if (error) throw dbError(error);
      return Number(data) || 0;
    },
    // Returned: the save waits for the new card to be in the cache before the editor closes.
    onSettled: () => {
      invalidate();
      return refetchDigitAliases();
    },
  });
}

/**
 * The editor closes when it saves, so nothing watches the digits any more: invalidating would only
 * mark them stale, and the persisted cache (fresh for an hour) would bring the old card back after a
 * reload. They are fetched again even when inactive.
 */
function useRefetchDigitAliases() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ingestionKeys.digitAliases, refetchType: 'all' });
}

/** The account keeps no debit card; its digits become history. Undo is saving the same card again. */
export function useRemoveAccountCard() {
  const refetchDigitAliases = useRefetchDigitAliases();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const { error } = await getSupabaseBrowserClient().rpc('remove_account_card', { p_account_id: accountId });
      if (error) throw dbError(error);
    },
    onSettled: refetchDigitAliases,
  });
}

export function useConfirmOwnTransfer() {
  const invalidate = useInvalidateAfterReview();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (emailId: string): Promise<string> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('confirm_own_transfer', {
        p_email_id: emailId,
        p_check_existing: true,
      });
      if (error) throw dbError(error);
      return data as string;
    },
    onSettled: invalidate,
  });
}

/**
 * Movements that look like the one in a waiting email (inbox_matches decides). Never restored from
 * the device and always read again: a movement may have been written or changed since.
 */
export function useInboxMatches(emailId: string | null, accountId: string | null) {
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: ingestionKeys.matches(emailId ?? '', accountId),
    enabled: emailId !== null,
    staleTime: 0,
    retry: 1,
    queryFn: async (): Promise<InboxMatch[]> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('inbox_matches', {
        p_email_id: emailId!,
        ...(accountId ? { p_account_id: accountId } : {}),
      });
      if (error) throw dbError(error);
      return (data ?? []) as InboxMatch[];
    },
  });
}

/** «Sí, es el mismo»: the email joins that movement. On failure nothing is refreshed, so what is shown stays to be read. */
export function useLinkInboundEmail() {
  const invalidate = useInvalidateAfterReview();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (link: { emailId: string; transactionId: string; accountId: string | null }) => {
      const { error } = await getSupabaseBrowserClient().rpc('link_inbound_email', {
        p_email_id: link.emailId,
        p_transaction_id: link.transactionId,
        ...(link.accountId ? { p_account_id: link.accountId } : {}),
      });
      if (error) throw dbError(error);
    },
    onSuccess: invalidate,
  });
}

/** Undo of a join, or of «Sí, es la misma» with its two emails: `rows` wait again at once. */
export function useUnlinkInboundEmail() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAfterReview();
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async ({ emailId }: { emailId: string; rows: ReviewRow[] }) => {
      const { error } = await getSupabaseBrowserClient().rpc('unlink_inbound_email', { p_email_id: emailId });
      if (error) throw dbError(error);
    },
    onSuccess: (_data, { rows }) => restorePendingReviews(queryClient, rows),
    onSettled: invalidate,
  });
}

export function useDismissInboundEmail() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateAfterReview({ keepPending: true });
  const { dbError } = useErrorText();
  return useMutation({
    mutationFn: async (emailId: string) => {
      const { error } = await getSupabaseBrowserClient().rpc('dismiss_inbound_email', { p_email_id: emailId });
      if (error) throw dbError(error);
    },
    // Before the caller shows the row again: the cached queue must not bring it back while the
    // refetch is on its way. Runs for every dismiss, even when several overlap.
    onSuccess: (_data, emailId) => dropPendingReview(queryClient, emailId),
    onSettled: invalidate,
  });
}
