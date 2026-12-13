'use client';

import React, { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import QueryProvider from './QueryProvider';
import ModalProvider from './ModalProvider';
import StoreInitializer from './StoreInitializer';

import { useRouter } from 'next/navigation';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { transactionKeys } from '@/lib/transaction-keys';
import { accountKeys } from '@/lib/account-keys';
import { catalogKeys } from '@/lib/catalog-keys';

interface DashboardProvidersProps {
  children: React.ReactNode;
  /** The signed-in user, or null when the server could not tell (offline). */
  userId: string | null;
  primaryAccountId: string | null;
  institutionId: string | null;
  currencyPreference: 'DOP' | 'USD' | null;
  initialData: {
    // Forwarded untouched into the query cache (setQueryData); never read here.
    accounts: unknown[];
    tags: unknown[];
    categories: unknown[];
    institutions: unknown[];
    transactions: unknown[];
    transactionsTotal: number;
  };
}

function AuthWatcher() {
  const router = useRouter();
  const queryClient = useQueryClient();

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      // An offline sign-out event must not wipe the cache the user still needs.
      const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

      // 2. La app arranca (INITIAL_SESSION), estamos ONLINE, pero la sesión es inválida (!session)
      if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session && isOnline)) {
        queryClient.clear();
        router.push('/sign-in');
        router.refresh();
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router, queryClient]);

  return null;
}

// Seeds the TanStack Query cache with the data the server already rendered.
function DataHydrator({ initialData }: { initialData: DashboardProvidersProps['initialData'] }) {
  const queryClient = useQueryClient();

  useEffect(() => {
    // Only overwrite the cache with non-empty server data: offline, the server
    // sends [] and the persisted IndexedDB copy must win.
    
    if (initialData.accounts && initialData.accounts.length > 0) {
      queryClient.setQueryData(accountKeys.all, initialData.accounts);
    }
    
    if (initialData.tags && initialData.tags.length > 0) {
      queryClient.setQueryData(catalogKeys.tags, initialData.tags);
    }
    
    if (initialData.categories && initialData.categories.length > 0) {
      queryClient.setQueryData(catalogKeys.categories, initialData.categories);
    }
    
    if (initialData.institutions && initialData.institutions.length > 0) {
      queryClient.setQueryData(catalogKeys.institutions, initialData.institutions);
    }
    
    if (initialData.transactions && initialData.transactions.length > 0) {
      // Server data is the unfiltered, global first page. The hook applies a
      // client-side date sanitation in its queryFn; rows are passed as-is here.
      queryClient.setQueryData(transactionKeys.list({ page: 1 }), {
        transactions: initialData.transactions,
        total: initialData.transactionsTotal,
      });
    }
  }, [initialData, queryClient]);

  return null;
}

export default function DashboardProviders({
  children,
  userId,
  primaryAccountId,
  institutionId,
  currencyPreference,
  initialData,
}: DashboardProvidersProps): React.JSX.Element {
  return (
    <QueryProvider userId={userId}>
      {/* Inside QueryProvider so it can clear the cache on sign-out. */}
      <AuthWatcher />
      
      {/* El Hydrator debe estar dentro del QueryProvider */}
      <DataHydrator initialData={initialData} />
      
      <StoreInitializer 
        primaryAccountId={primaryAccountId}
        institutionId={institutionId}
        currencyPreference={currencyPreference}
      />
      <ModalProvider />
      {children}
    </QueryProvider>
  );
}