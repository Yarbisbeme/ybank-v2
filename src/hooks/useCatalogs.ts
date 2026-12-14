'use client'

import { keepPreviousData, onlineManager, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { filterCachedMovements, type CachedMovement } from '@/lib/offline-movements';
import { useIsOnline } from '@/hooks/useIsOnline';
import { createTag } from '@/lib/actions/tags';
import { createAccount, updateAccount } from '@/lib/actions/accounts';
import { saveTransaction, deleteTransaction } from '@/lib/actions/transactions';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import {
  fetchAccounts,
  fetchCategories,
  fetchInstitutions,
  fetchProfile,
  fetchTags,
  fetchTransactions,
} from '@/lib/queries/reads';
import { useFilterStore } from '@/store/useFilterStore';
import { useSearchParams } from 'next/navigation';
import { updateProfile } from '@/lib/actions/profile';
import { toast } from 'sonner';
import { ProfileUpdateInput } from '@/types';
import { storageService } from '@/lib/actions/storageService';
import { transactionKeys, TRANSACTIONS_PAGE_SIZE } from '@/lib/transaction-keys';
import { accountKeys } from '@/lib/account-keys';
import { catalogKeys } from '@/lib/catalog-keys';
import { metricsKeys } from '@/lib/metrics-keys';

const isOffline = () => typeof window !== 'undefined' && !navigator.onLine;

/** A write refused because there is no connection: its message is already the whole sentence. */
class OfflineSaveError extends Error {}

/**
 * What the transaction form sends. saveTransaction validates it on the server (it takes unknown);
 * here only the fields the optimistic row reads are named.
 */
type SaveTransactionPayload = {
  id?: string;
  note?: string | null;
  description?: string | null;
  date?: string | null;
} & Record<string, unknown>;

/** A cached transactions list page, as the optimistic updates touch it. */
type TransactionListCache = { transactions: Array<{ id?: string } & Record<string, unknown>>; total: number };

export const sanitizeDate = (rawDate: string | Date | null | undefined): string => {
  if (!rawDate) return new Date().toISOString().split('T')[0];
  
  if (typeof rawDate === 'string') {
    return rawDate.split('T')[0].split(' ')[0]; 
  }
  
  // A native Date: its local calendar day.
  const year = rawDate.getFullYear();
  const month = String(rawDate.getMonth() + 1).padStart(2, '0');
  const day = String(rawDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export function useInstitutions() {
  return useQuery({
    queryKey: catalogKeys.institutions,
    queryFn: async () => await fetchInstitutions(getSupabaseBrowserClient()),
    staleTime: 24 * 60 * 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

export function useCategories() {
  return useQuery({
    queryKey: catalogKeys.categories,
    queryFn: async () => await fetchCategories(getSupabaseBrowserClient()),
    staleTime: 24 * 60 * 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

export function useTags() {
  return useQuery({
    queryKey: catalogKeys.tags,
    queryFn: async () => await fetchTags(getSupabaseBrowserClient()),
    staleTime: 10 * 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

export function useAccounts() {
  return useQuery({
    queryKey: accountKeys.all,
    queryFn: async () => await fetchAccounts(getSupabaseBrowserClient()),
    staleTime: 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined',
    placeholderData: keepPreviousData, 
  });
}

export function useTransactionsList(page: number = 1) {
  const filters = useFilterStore();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const rawAccountId = searchParams.get('accountId');
  const queryAccountId = (!rawAccountId || rawAccountId === 'global') ? null : rawAccountId;
  const isOnline = useIsOnline();

  const query = useQuery({
    queryKey: transactionKeys.list({
      accountId: queryAccountId,
      type: filters.type,
      categoryId: filters.categoryId,
      startDate: filters.startDate,
      endDate: filters.endDate,
      tagId: filters.tagId,
      search: filters.search,
      page,
    }),
    queryFn: async () => {

      // Offline: filter in memory what this device already has for this view (doc 01 A.3), never
      // an unfiltered page under a filter. The result is marked offline and refetched on reconnect.
      if (!onlineManager.isOnline()) {
        const cached = queryClient.getQueriesData<{ transactions?: CachedMovement[] }>({
          queryKey: transactionKeys.byAccount(queryAccountId),
        });
        return filterCachedMovements(
          cached.map(([, data]) => data?.transactions ?? []),
          filters,
          { page, pageSize: TRANSACTIONS_PAGE_SIZE },
        );
      }

      const activeFilters = {
        ...(filters.type && { type: filters.type }), 
        ...(filters.categoryId && { categoryId: filters.categoryId }),
        ...(filters.startDate && { startDate: filters.startDate }),
        ...(filters.endDate && { endDate: filters.endDate }),
        ...(filters.tagId && { tagId: filters.tagId }), 
        ...(filters.search && { search: filters.search }),
      };

      return fetchTransactions(getSupabaseBrowserClient(), {
        page,
        pageSize: TRANSACTIONS_PAGE_SIZE,
        accountId: queryAccountId || undefined,
        filters: activeFilters,
      });
    },
    placeholderData: keepPreviousData,
    networkMode: 'offlineFirst',
  });

  // An offline result is a partial view; once the connection is back (or when one was restored
  // from IndexedDB) the server's answer replaces it instead of waiting for staleTime.
  const { refetch } = query;
  const showingOffline = Boolean((query.data as { offline?: boolean } | undefined)?.offline);
  useEffect(() => {
    if (isOnline && showingOffline) void refetch();
  }, [isOnline, showingOffline, refetch]);

  return query;
}

export function useProfile() {
  return useQuery({
    queryKey: catalogKeys.profile,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      // The session is local (no network round trip); RLS still checks the token on the query.
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) throw new Error('unauthorized');
      return await fetchProfile(supabase, session.user.id);
    },
    staleTime: 1000 * 60 * 15, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: ProfileUpdateInput) => {
      const response = await updateProfile(data);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSuccess: (response) => {
      queryClient.setQueryData(catalogKeys.profile, response.data);
      queryClient.invalidateQueries({ queryKey: catalogKeys.profile });
    },
  });
}

// ============================================================================
// Writes that fail at once when offline
// ============================================================================

export function useSaveTransaction() {
  const queryClient = useQueryClient();
  const tForm = useTranslations('movementForm');
  const tFeedback = useTranslations('feedback.movements');

  return useMutation({
    // Never paused: offline the save fails at once and says so, the optimistic row is rolled
    // back and the form keeps what was typed. A paused save looked saved, could be lost when the
    // app closed and is not idempotent (save_transaction has no client id yet, doc 01 A.3).
    networkMode: 'always',
    mutationFn: async (payload: SaveTransactionPayload) => {
      if (!onlineManager.isOnline()) {
        throw new OfflineSaveError(tForm('offlineNotSaved'));
      }

      // The date column is a plain YYYY-MM-DD: drop any time part before sending.
      const safePayload = {
        ...payload,
        date: sanitizeDate(payload.date)
      };

      const response = await saveTransaction(safePayload);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    
    onMutate: async (newTx) => {
      await queryClient.cancelQueries({ queryKey: transactionKeys.all });
      const previousState = queryClient.getQueriesData({ queryKey: transactionKeys.all });

      queryClient.setQueriesData<TransactionListCache>({ queryKey: transactionKeys.all }, (old) => {
        if (!old || !old.transactions) return old;

        // The optimistic row keeps the same calendar day as the saved one.
        const optimisticTx = {
          ...newTx,
          // The form sends the note as `note`; rows read `description` (the server
          // maps it). Without this the new row reads "Movimiento" until the refetch.
          description: newTx.note ?? newTx.description,
          date: sanitizeDate(newTx.date),
          id: newTx.id || `temp-id-${Date.now()}`,
          status: 'pending', 
        };

        const updatedTransactions = newTx.id
          ? old.transactions.map((tx) => tx.id === newTx.id ? { ...tx, ...optimisticTx } : tx)
          : [optimisticTx, ...old.transactions];

        return {
          ...old,
          transactions: updatedTransactions,
          total: old.total + (newTx.id ? 0 : 1)
        };
      });

      return { previousState };
    },

    onError: (err, newTx, context) => {
      if (context?.previousState) {
        context.previousState.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error(err instanceof OfflineSaveError ? err.message : tFeedback('saveFailed', { message: err.message }));
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      queryClient.invalidateQueries({ queryKey: accountKeys.all });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },

    onSuccess: () => {
      toast.success(tFeedback('saved'));
    }
  });
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient();
  const tFeedback = useTranslations('feedback.movements');

  return useMutation({
    mutationFn: async (id: string) => {
      if (isOffline()) {
        throw new OfflineSaveError(tFeedback('deleteOffline'));
      }
      const response = await deleteTransaction(id);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    
    onMutate: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: transactionKeys.all });
      const previousState = queryClient.getQueriesData({ queryKey: transactionKeys.all });

      queryClient.setQueriesData<TransactionListCache>({ queryKey: transactionKeys.all }, (old) => {
        if (!old || !old.transactions) return old;

        return {
          ...old,
          transactions: old.transactions.filter((tx) => tx.id !== deletedId),
          total: Math.max(0, old.total - 1)
        };
      });

      return { previousState };
    },

    onError: (err, deletedId, context) => {
      if (context?.previousState) {
        context.previousState.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error(err instanceof OfflineSaveError ? err.message : tFeedback('deleteFailed', { message: err.message }));
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      queryClient.invalidateQueries({ queryKey: accountKeys.all });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },

    onSuccess: () => {
      toast.success(tFeedback('deleted'));
    }
  });
}

export function useSaveAccount() {
  const queryClient = useQueryClient();
  const tFeedback = useTranslations('feedback.accounts');

  return useMutation({
    // Validated by the account actions (Zod); only the id decides create or update.
    mutationFn: async (payload: { id?: string } & Record<string, unknown>) => {
      const response = payload.id
        ? await updateAccount(payload.id, payload)
        : await createAccount(payload);
        
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: accountKeys.all });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
      // A balance change creates an "Ajuste de saldo" movement.
      if ('adjusted' in response && response.adjusted) {
        queryClient.invalidateQueries({ queryKey: transactionKeys.all });
        toast.success(tFeedback('savedAdjusted'));
      } else {
        toast.success(tFeedback('saved'));
      }
    }
  });
}

export function useSaveTag() {
  const queryClient = useQueryClient();
  const tFeedback = useTranslations('feedback.tags');

  return useMutation({
    mutationFn: async (name: string) => {
      const response = await createTag(name);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSuccess: (response) => {
      queryClient.setQueryData<unknown[]>(catalogKeys.tags, (old) => {
        return old ? [...old, response.data] : [response.data];
      });
      toast.success(tFeedback('created'));
    }
  });
}

export function useGlobalSearch(searchQuery: string) {
  return useQuery({
    queryKey: catalogKeys.globalSearch(searchQuery),
    queryFn: async () => {
      return await fetchTransactions(getSupabaseBrowserClient(), {
        page: 1,
        pageSize: 5, // The palette only previews five
        filters: { search: searchQuery } 
      });
    },
    enabled: searchQuery.trim().length > 2 && typeof window !== 'undefined' && navigator.onLine,
    staleTime: 1000 * 60 * 2,
  });
}


export function useUploadAvatar() {
  return useMutation({
    mutationFn: async ({ file, userId }: { file: File, userId: string }) => {
      const url = await storageService.uploadAvatar(file, userId)
      return { url }
    }
  })
}