'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSupabaseBrowserClient } from '@/shared/supabase/browser'
import type { Json } from '@/shared/supabase/database.types'
import { useErrorText } from '@/i18n/use-error-text'
import { accountKeys } from '@/lib/account-keys'
import { ingestionKeys } from '@/lib/ingestion-keys'
import { metricsKeys } from '@/lib/metrics-keys'
import { statementKeys } from '@/lib/statement-keys'
import { transactionKeys } from '@/lib/transaction-keys'
import type {
  NormalizedStatement,
  StatementApplyDecisions,
  StatementApplyResult,
  StatementPreview,
} from '@/features/statements/core/types'

export interface StatementImportSummary {
  id: string
  account_id: string
  source_format: string
  period_start: string
  period_end: string
  currency: string
  lines_added: number
  lines_matched: number
  applied_at: string | null
  created_at: string
}

export function useAccountStatementImports(accountId: string | null | undefined) {
  const { dbError } = useErrorText()

  return useQuery({
    queryKey: accountId ? statementKeys.byAccount(accountId) : statementKeys.all,
    enabled: Boolean(accountId) && typeof window !== 'undefined',
    staleTime: 60_000,
    queryFn: async () => {
      if (!accountId) return [] as StatementImportSummary[]
      const supabase = getSupabaseBrowserClient()
      const { data, error } = await supabase
        .from('statement_imports')
        .select(
          'id, account_id, source_format, period_start, period_end, currency, lines_added, lines_matched, applied_at, created_at',
        )
        .eq('account_id', accountId)
        .order('applied_at', { ascending: false, nullsFirst: false })
        .limit(5)

      if (error) {
        throw dbError(error)
      }
      return (data ?? []) as StatementImportSummary[]
    },
  })
}

export function useStatementPreview() {
  const { dbError } = useErrorText()

  return useMutation({
    mutationFn: async (statement: NormalizedStatement): Promise<StatementPreview> => {
      const supabase = getSupabaseBrowserClient()
      const { data, error } = await supabase.rpc('statement_preview', {
        p_statement: statement as unknown as Json,
      })

      if (error) {
        throw dbError(error)
      }
      return data as unknown as StatementPreview
    },
  })
}

export function useStatementApply() {
  const queryClient = useQueryClient()
  const { dbError } = useErrorText()

  return useMutation({
    mutationFn: async (params: {
      statement: NormalizedStatement
      decisions: StatementApplyDecisions
    }): Promise<StatementApplyResult> => {
      const supabase = getSupabaseBrowserClient()
      const { data, error } = await supabase.rpc('statement_apply', {
        p_statement: params.statement as unknown as Json,
        p_decisions: params.decisions as unknown as Json,
      })

      if (error) {
        throw dbError(error)
      }
      return data as unknown as StatementApplyResult
    },
    onSuccess: (_result, params) => {
      queryClient.invalidateQueries({ queryKey: accountKeys.all })
      queryClient.invalidateQueries({ queryKey: transactionKeys.all })
      queryClient.invalidateQueries({ queryKey: metricsKeys.all })
      queryClient.invalidateQueries({ queryKey: statementKeys.all })
      // A statement by email leaves the Buzón in the same transaction (phase F).
      if (params.decisions.inboundEmailId) queryClient.invalidateQueries({ queryKey: ingestionKeys.all })
    },
  })
}
