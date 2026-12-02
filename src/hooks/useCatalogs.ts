'use client'

import { keepPreviousData, onlineManager, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { filterCachedMovements, type CachedMovement } from '@/lib/offline-movements';
import { useIsOnline } from '@/hooks/useIsOnline';
import { createTag } from '@/lib/actions/tags';
import { createAccount, updateAccount } from '@/lib/actions/accounts';
import { saveTransaction, deleteTransaction, updateSubTransaction } from '@/lib/actions/transactions';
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
import { metricsKeys } from '@/lib/metrics-keys';

const isOffline = () => typeof window !== 'undefined' && !navigator.onLine;

/** A save refused because there is no connection: its message is already the whole sentence. */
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

/** A row of fetchTransactions, with the fields the account view reshapes. */
type ListRowFromServer = {
  type: string;
  amount: number;
  date: string;
  is_split_child?: boolean;
  account_id?: string | null;
  transfer_to_account_id?: string | null;
  target_amount?: number | null;
} & Record<string, unknown>;

/** A cached transactions list page, as the optimistic updates touch it. */
type TransactionListCache = { transactions: Array<{ id?: string } & Record<string, unknown>>; total: number };

export const sanitizeDate = (rawDate: string | Date | null | undefined): string => {
  if (!rawDate) return new Date().toISOString().split('T')[0];
  
  if (typeof rawDate === 'string') {
    return rawDate.split('T')[0].split(' ')[0]; 
  }
  
  // Si llega un objeto Date nativo
  const year = rawDate.getFullYear();
  const month = String(rawDate.getMonth() + 1).padStart(2, '0');
  const day = String(rawDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// 🏦 1. Hook para Instituciones (Bancos)
export function useInstitutions() {
  return useQuery({
    queryKey: ['institutions'],
    queryFn: async () => await fetchInstitutions(getSupabaseBrowserClient()),
    staleTime: 24 * 60 * 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

// 📂 2. Hook para Categorías
export function useCategories() {
  return useQuery({
    queryKey: ['categories'],
    queryFn: async () => await fetchCategories(getSupabaseBrowserClient()),
    staleTime: 24 * 60 * 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

// 🏷️ 3. Hook para Etiquetas (Tags)
export function useTags() {
  return useQuery({
    queryKey: ['tags'],
    queryFn: async () => await fetchTags(getSupabaseBrowserClient()),
    staleTime: 10 * 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

// 💳 4. Hook para Cuentas
export function useAccounts() {
  return useQuery({
    queryKey: ['accounts'],
    queryFn: async () => await fetchAccounts(getSupabaseBrowserClient()),
    staleTime: 60 * 1000, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined',
    placeholderData: keepPreviousData, 
  });
}

// 💳 5. Hook para Transacciones (Con Escudo Protector de Aplanamiento)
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
          queryKey: ['transactions', queryAccountId],
        });
        return filterCachedMovements(
          cached.map(([, data]) => data?.transactions ?? []),
          filters,
          { page, pageSize: TRANSACTIONS_PAGE_SIZE },
        );
      }

      // 🟢 MODO ONLINE
      const activeFilters = {
        ...(filters.type && { type: filters.type }), 
        ...(filters.categoryId && { categoryId: filters.categoryId }),
        ...(filters.startDate && { startDate: filters.startDate }),
        ...(filters.endDate && { endDate: filters.endDate }),
        ...(filters.tagId && { tagId: filters.tagId }), 
        ...(filters.search && { search: filters.search }),
      };

      const response = await fetchTransactions(getSupabaseBrowserClient(), {
        page: page,
        pageSize: TRANSACTIONS_PAGE_SIZE,
        accountId: queryAccountId || undefined, 
        filters: activeFilters 
      });

      if (response && response.transactions) {
        response.transactions = response.transactions.map((tx: ListRowFromServer) => {
          
          // 🛡️ ESCUDO PROTECTOR: Si el servidor ya aplanó esto (ej. DGII de $1.50), lo pasamos intacto.
          if (tx.is_split_child) {
            return {
              ...tx,
              date: sanitizeDate(tx.date)
              // No tocamos 'amount' ni 'type', respetamos la orden del servidor.
            };
          }

          // 🔄 LÓGICA NORMAL PARA TRANSACCIONES RAÍZ
          let morphedType = tx.type;
          let finalAmount = tx.amount;
          
          if (queryAccountId && tx.type === 'transfer') {
            if (tx.transfer_to_account_id === queryAccountId) {
              morphedType = 'income';
              finalAmount = tx.target_amount || tx.amount;
            } else if (tx.account_id === queryAccountId) {
              morphedType = 'expense';
            }
          }

          return {
            ...tx,
            type: morphedType,
            original_type: tx.type,
            amount: finalAmount,
            date: sanitizeDate(tx.date)
          };
        });
      }

      return response;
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

// 💡 HOOK PARA LEER EL PERFIL
export function useProfile() {
  return useQuery({
    queryKey: ['user-profile'],
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      // The session is local (no network round trip); RLS still checks the token on the query.
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) throw new Error('No autorizado');
      return await fetchProfile(supabase, session.user.id);
    },
    staleTime: 1000 * 60 * 15, 
    gcTime: 1000 * 60 * 60 * 24,
    networkMode: 'offlineFirst',
    enabled: typeof window !== 'undefined'
  });
}

// Hook para actualizar el perfil
export function useUpdateProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: ProfileUpdateInput) => {
      const response = await updateProfile(data);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSuccess: (response) => {
      queryClient.setQueryData(['user-profile'], response.data);
      queryClient.invalidateQueries({ queryKey: ['user-profile'] });
    },
  });
}

// ============================================================================
// 🚀 HOOKS CON INTERRUPCIÓN DE RED OFFLINE
// ============================================================================

export function useSaveTransaction() {
  const queryClient = useQueryClient();
  const tForm = useTranslations('movementForm');

  return useMutation({
    // Never paused: offline the save fails at once and says so, the optimistic row is rolled
    // back and the form keeps what was typed. A paused save looked saved, could be lost when the
    // app closed and is not idempotent (save_transaction has no client id yet, doc 01 A.3).
    networkMode: 'always',
    mutationFn: async (payload: SaveTransactionPayload) => {
      if (!onlineManager.isOnline()) {
        throw new OfflineSaveError(tForm('offlineNotSaved'));
      }

      // 💡 INTERCEPTOR DE ESCRITURA (POST/PUT): Limpiamos la fecha antes de enviarla
      const safePayload = {
        ...payload,
        date: sanitizeDate(payload.date)
      };

      const response = await saveTransaction(safePayload);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    
    onMutate: async (newTx) => {
      await queryClient.cancelQueries({ queryKey: ['transactions'] });
      const previousState = queryClient.getQueriesData({ queryKey: ['transactions'] });

      queryClient.setQueriesData<TransactionListCache>({ queryKey: ['transactions'] }, (old) => {
        if (!old || !old.transactions) return old;

        // 💡 OPTIMISTIC UPDATE: Aseguramos que la UI instantánea tampoco cambie de día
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
      toast.error(err instanceof OfflineSaveError ? err.message : `Error al guardar: ${err.message}`);
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },

    onSuccess: () => {
      toast.success('Transacción registrada con éxito');
    }
  });
}

// 🗑️ HOOK PARA ELIMINAR TRANSACCIONES
export function useDeleteTransaction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      if (isOffline()) {
        throw new Error("No puedes eliminar transacciones en modo offline.");
      }
      const response = await deleteTransaction(id);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    
    onMutate: async (deletedId) => {
      await queryClient.cancelQueries({ queryKey: ['transactions'] });
      const previousState = queryClient.getQueriesData({ queryKey: ['transactions'] });

      queryClient.setQueriesData<TransactionListCache>({ queryKey: ['transactions'] }, (old) => {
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
      toast.error(`Error al eliminar: ${err.message}`);
    },

    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },

    onSuccess: () => {
      toast.success('Transacción eliminada permanentemente');
    }
  });
}

export function useUpdateSubTransaction() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ itemId, input }: { itemId: string, input: Parameters<typeof updateSubTransaction>[1] }) => {
      const response = await updateSubTransaction(itemId, input);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSuccess: () => {
      toast.success('Ítem actualizado correctamente');
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },
    onError: (error) => {
      toast.error(`Error al actualizar el ítem: ${error.message}`);
    }
  });
}

// 🏦 HOOK PARA CREAR/EDITAR CUENTAS
export function useSaveAccount() {
  const queryClient = useQueryClient();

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
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
      // A balance change creates an "Ajuste de saldo" movement.
      if ('adjusted' in response && response.adjusted) {
        queryClient.invalidateQueries({ queryKey: transactionKeys.all });
        toast.success('Cuenta guardada. La diferencia de saldo se registró como "Ajuste de saldo".');
      } else {
        toast.success('Cuenta guardada');
      }
    }
  });
}

export function useSaveTag() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (name: string) => {
      const response = await createTag(name);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSuccess: (response) => {
      queryClient.setQueryData<unknown[]>(['tags'], (old) => {
        return old ? [...old, response.data] : [response.data];
      });
      toast.success('Etiqueta creada');
    }
  });
}

export function useGlobalSearch(searchQuery: string) {
  return useQuery({
    queryKey: ['global-search', searchQuery],
    queryFn: async () => {
      return await fetchTransactions(getSupabaseBrowserClient(), {
        page: 1,
        pageSize: 5, // Solo necesitamos un preview de 5 ítems para el modal
        filters: { search: searchQuery } 
      });
    },
    enabled: searchQuery.trim().length > 2 && typeof window !== 'undefined' && navigator.onLine,
    staleTime: 1000 * 60 * 2, // Caché de 2 minutos
  });
}


export function useUploadAvatar() {
  return useMutation({
    mutationFn: async ({ file, userId }: { file: File, userId: string }) => {
      // Delegamos la responsabilidad al servicio correspondiente
      const url = await storageService.uploadAvatar(file, userId)
      return { url }
    }
  })
}