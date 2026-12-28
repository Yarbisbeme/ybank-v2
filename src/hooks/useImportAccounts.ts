'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Json } from '@/shared/supabase/database.types';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { dbErrorRef, type ErrorRef } from '@/shared/i18n/errors';
import { accountKeys } from '@/lib/account-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import { transactionKeys } from '@/lib/transaction-keys';
import type {
  ImportWorkbookRpcResult,
  WorkbookImportInput,
} from '@/features/account-import/core/types';

export class ImportAccountsRpcError extends Error {
  constructor(public readonly ref: ErrorRef) {
    super(ref.key ?? ref.text);
    this.name = 'ImportAccountsRpcError';
  }
}

async function callImportWorkbookRpc(
  input: WorkbookImportInput,
  dryRun: boolean,
): Promise<ImportWorkbookRpcResult> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase.rpc('import_workbook', {
    p_accounts: input.accounts as unknown as Json,
    p_movements: input.movements as unknown as Json,
    p_dry_run: dryRun,
  });

  if (error) {
    throw new ImportAccountsRpcError(dbErrorRef(error));
  }

  return data as unknown as ImportWorkbookRpcResult;
}

/** Validates both sheets against Postgres rules and says what each row would do, writing nothing. */
export function useValidateWorkbookImport() {
  return useMutation({
    mutationFn: (input: WorkbookImportInput) => callImportWorkbookRpc(input, true),
  });
}

/** Creates the accounts and movements atomically via `import_workbook` and refreshes the caches. */
export function useCommitWorkbookImport() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: WorkbookImportInput) => callImportWorkbookRpc(input, false),
    onSuccess: (result) => {
      if (result.ok) {
        queryClient.invalidateQueries({ queryKey: accountKeys.all });
        queryClient.invalidateQueries({ queryKey: metricsKeys.all });
        queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      }
    },
  });
}
