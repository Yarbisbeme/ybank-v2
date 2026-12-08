'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Json } from '@/shared/supabase/database.types';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { dbErrorRef, type ErrorRef } from '@/shared/i18n/errors';
import { accountKeys } from '@/lib/account-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import type {
  ImportAccountRowInput,
  ImportAccountsRpcResult,
} from '@/features/account-import/core/types';

export class ImportAccountsRpcError extends Error {
  constructor(public readonly ref: ErrorRef) {
    super(ref.key ?? ref.text);
    this.name = 'ImportAccountsRpcError';
  }
}

async function callImportAccountsRpc(
  rows: ImportAccountRowInput[],
  dryRun: boolean,
): Promise<ImportAccountsRpcResult> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('import_accounts', {
    p_rows: rows as unknown as Json,
    p_dry_run: dryRun,
  });

  if (error) {
    throw new ImportAccountsRpcError(dbErrorRef(error));
  }

  return data as unknown as ImportAccountsRpcResult;
}

/** Validates spreadsheet rows against Postgres rules without writing any accounts. */
export function useValidateAccountsImport() {
  return useMutation({
    mutationFn: (rows: ImportAccountRowInput[]) => callImportAccountsRpc(rows, true),
  });
}

/** Creates all validated accounts atomically via `import_accounts` and refreshes cached catalogs. */
export function useCommitAccountsImport() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (rows: ImportAccountRowInput[]) => callImportAccountsRpc(rows, false),
    onSuccess: (result) => {
      if (result.ok) {
        queryClient.invalidateQueries({ queryKey: accountKeys.all });
        queryClient.invalidateQueries({ queryKey: metricsKeys.all });
      }
    },
  });
}
