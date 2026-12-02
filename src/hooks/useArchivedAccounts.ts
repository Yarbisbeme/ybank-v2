'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { useErrorText } from '@/i18n/use-error-text';
import { accountKeys } from '@/lib/account-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import { ACCOUNT_SELECT_QUERY } from '@/lib/queries/reads';
import { archiveAccount, deleteAccount, reactivateAccount } from '@/lib/actions/accounts';
import { archivedAccountRows, type ArchivedAccountRow } from '@/lib/archived-accounts';
import type { Account } from '@/types';

export type ArchivedCard = ArchivedAccountRow<Account & { linked_card_id: string | null }>;

/**
 * Archived accounts (is_active = false) for "Cuentas archivadas", with the same columns as the
 * active ones (so each draws its real card) and how many movements each has (as source or
 * destination, under RLS). The count only decides whether "Eliminar" is offered; delete_account
 * refuses an account with movements whatever the screen shows.
 */
export function useArchivedAccounts() {
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: accountKeys.archived,
    queryFn: async (): Promise<ArchivedCard[]> => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('accounts')
        .select(ACCOUNT_SELECT_QUERY)
        .eq('is_active', false);
      if (error) throw dbError(error);
      const accounts = (data ?? []) as unknown as Array<Account & { linked_card_id: string | null }>;

      const counts: Record<string, number> = {};
      await Promise.all(
        accounts.map(async (account) => {
          const { count, error: countError } = await supabase
            .from('transactions')
            .select('id', { count: 'exact', head: true })
            .or(`account_id.eq.${account.id},transfer_to_account_id.eq.${account.id}`);
          // An unknown count leaves the account without "Eliminar" (never a guess).
          if (!countError && typeof count === 'number') counts[account.id] = count;
        }),
      );
      return archivedAccountRows(accounts, counts);
    },
  });
}

/** Refreshes active and archived accounts (one 'accounts' root) and the metrics they feed. */
export function useRefreshAccounts() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: accountKeys.all }),
        queryClient.invalidateQueries({ queryKey: metricsKeys.all }),
      ]),
    [queryClient],
  );
}

/**
 * reactivate_account: the account and its dollar side come back to Cuentas and Inicio at once. The
 * sheet keeps the card in view by itself while it fills and "Deshacer" lasts (cardsOnTheTable).
 */
export function useReactivateAccount() {
  const refresh = useRefreshAccounts();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const response = await reactivateAccount(accountId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    // Not awaited: the sheet must take the card over before the new list arrives without it.
    onSettled: () => void refresh(),
  });
}

/** archive_account: "Deshacer" after reactivating puts it back (both sides of a dual card). */
export function useArchiveAccount() {
  const refresh = useRefreshAccounts();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const response = await archiveAccount(accountId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSettled: refresh,
  });
}

/** delete_account: only without movements; otherwise its error says to keep it archived. */
export function useDeleteAccount() {
  const refresh = useRefreshAccounts();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const response = await deleteAccount(accountId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSettled: refresh,
  });
}
