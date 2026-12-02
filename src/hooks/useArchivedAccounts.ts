'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { useErrorText } from '@/i18n/use-error-text';
import { accountKeys } from '@/lib/account-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import { deleteAccount, reactivateAccount } from '@/lib/actions/accounts';
import {
  archivedAccountRows,
  type ArchivedAccountLike,
  type ArchivedAccountRow,
} from '@/lib/archived-accounts';

/**
 * Archived accounts (is_active = false) as rows for "Cuentas archivadas", with how many movements
 * each has (as source or destination, under RLS). The count only decides whether "Eliminar" is
 * offered; delete_account refuses an account with movements whatever the screen shows.
 */
export function useArchivedAccounts() {
  const { dbError } = useErrorText();
  return useQuery({
    queryKey: accountKeys.archived,
    queryFn: async (): Promise<ArchivedAccountRow[]> => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('accounts')
        .select('id, name, currency, linked_card_id, institution:institutions(name)')
        .eq('is_active', false);
      if (error) throw dbError(error);
      const accounts = (data ?? []) as unknown as ArchivedAccountLike[];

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

function useAfterAccountChange() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: accountKeys.all });
    void queryClient.invalidateQueries({ queryKey: metricsKeys.all });
  };
}

/** reactivate_account: the account and its dollar side come back to Cuentas and Inicio. */
export function useReactivateAccount() {
  const refresh = useAfterAccountChange();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const response = await reactivateAccount(accountId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSettled: refresh,
  });
}

/** delete_account: only without movements; otherwise its error says to keep it archived. */
export function useDeleteAccount() {
  const refresh = useAfterAccountChange();
  return useMutation({
    mutationFn: async (accountId: string) => {
      const response = await deleteAccount(accountId);
      if (!response.success) throw new Error(response.error);
      return response.data;
    },
    onSettled: refresh,
  });
}
