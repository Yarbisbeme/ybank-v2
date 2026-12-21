'use client';

import { useQueries, useQuery } from '@tanstack/react-query';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { metricsKeys } from '@/lib/metrics-keys';
import { dashboardWindow, toIsoDate, type SpendingRow } from '@/lib/spending';
import type { AccountMonthMetricsRow } from '@/components/accounts/account-detail';
import { useYBankStore } from '@/store/useYBankStore';
import { creditFaceFromSummary, type CardSummaryRow, type CreditFace } from '@/lib/credit-card';
import type { Account } from '@/types';
import type { CardCycleRow } from '@/lib/card-payment';
import { dbErrorText } from '@/shared/supabase/errors';
import type { MonthSavingsRow } from '@/lib/savings';
import type { Database } from '@/shared/supabase/database.types';

/** Monthly metrics of one account, computed in Postgres over all of its movements. */
export function useAccountMonthMetrics(accountId: string | null | undefined) {
  const month = toIsoDate(new Date()).slice(0, 7);
  return useQuery({
    queryKey: metricsKeys.account(accountId ?? '', month),
    enabled: Boolean(accountId),
    queryFn: async (): Promise<AccountMonthMetricsRow | null> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('account_month_metrics', {
        p_account_id: accountId,
      });
      if (error) throw new Error(dbErrorText(error));
      const row = (data as AccountMonthMetricsRow[] | null)?.[0];
      return row ? normalizeNumbers(row) : null;
    },
  });
}

/** Spending per day/currency/category since the first day of last month (all dashboard figures). */
export function useDashboardSpending() {
  const window = dashboardWindow();
  const query = useQuery({
    queryKey: metricsKeys.spending(window.from, window.to),
    queryFn: async (): Promise<SpendingRow[]> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('spending_by_day', {
        p_from: window.from,
        p_to: window.to,
      });
      if (error) throw new Error(dbErrorText(error));
      return ((data as SpendingRow[] | null) ?? []).map((r) => ({ ...r, total: Number(r.total) || 0 }));
    },
  });
  return { ...query, window };
}

/**
 * The month's savings (income minus spending) against the goal, measured in Postgres in the
 * person's currency. Under metricsKeys.all, so every write that moves money refreshes it.
 */
export function useMonthSavings(currency: string) {
  const { monthStart } = dashboardWindow();
  return useQuery({
    queryKey: metricsKeys.savings(currency, monthStart),
    queryFn: async (): Promise<MonthSavingsRow | null> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('month_savings', {});
      if (error) throw new Error(dbErrorText(error));
      const rows = (data as MonthSavingsRow[] | null) ?? [];
      return rows[0] ?? null;
    },
    // One retry: three left a skeleton on Inicio for several seconds before the error showed.
    retry: 1,
  });
}

// numeric columns may arrive as strings depending on the driver; the UI wants numbers.
function normalizeNumbers(row: AccountMonthMetricsRow): AccountMonthMetricsRow {
  return {
    ...row,
    month_spend: Number(row.month_spend) || 0,
    month_count: Number(row.month_count) || 0,
    month_income: Number(row.month_income) || 0,
    month_inflow: Number(row.month_inflow) || 0,
    month_outflow: Number(row.month_outflow) || 0,
    prev_month_spend: Number(row.prev_month_spend) || 0,
    // Absent until the migration that adds it is applied: no figure, never a made-up 0.
    prev_same_day_spend: row.prev_same_day_spend == null ? null : Number(row.prev_same_day_spend) || 0,
    uncategorized_count: Number(row.uncategorized_count) || 0,
  };
}

/**
 * credit_card_summary (Postgres) for each credit card shown, with the app's
 * exchange rate (DOP per USD) for the approximate "available". Pass the visible
 * cards only: the summary of a dual card already includes its dollar side.
 */
export function useCreditCardSummaries(cards: Account[]) {
  const usdRate = useYBankStore((s) => s.preferredRate?.rate ?? null);
  const creditCards = cards.filter((card) => card.type === 'credit_card');

  const results = useQueries({
    queries: creditCards.map((card) => ({
      queryKey: metricsKeys.card(card.id, usdRate),
      queryFn: async (): Promise<CardSummaryRow | null> => {
        const { data, error } = await getSupabaseBrowserClient().rpc('credit_card_summary', {
          p_card_id: card.id,
          ...(usdRate ? { p_usd_rate: usdRate } : {}),
        });
        if (error) throw new Error(dbErrorText(error));
        return ((data as CardSummaryRow[] | null) ?? [])[0] ?? null;
      },
    })),
  });

  const summaries = new Map<string, CardSummaryRow>();
  const faces = new Map<string, CreditFace>();
  creditCards.forEach((card, index) => {
    const row = results[index]?.data;
    if (row) {
      summaries.set(card.id, row);
      faces.set(card.id, creditFaceFromSummary(row, usdRate !== null));
    }
  });
  // isLoaded: every card asked has answered, so a missing summary means there is none.
  return { summaries, faces, hasRate: usdRate !== null, isLoaded: results.every((r) => !r.isPending) };
}

/**
 * The day of each cash account's latest expense (Cuentas critique point 5, 2026-12-21): a cash
 * card has no number, so its foot says when you last spent from it. Balance adjustments are not
 * spending. An account with no expense yet has no entry.
 */
export function useCashLastSpend(accounts: Account[]) {
  const cash = accounts.filter((account) => account.type === 'cash');
  const results = useQueries({
    queries: cash.map((account) => ({
      queryKey: metricsKeys.lastSpend(account.id),
      queryFn: async (): Promise<string | null> => {
        const { data, error } = await getSupabaseBrowserClient()
          .from('transactions')
          .select('date')
          .eq('account_id', account.id)
          .eq('type', 'expense')
          .eq('is_balance_adjustment', false)
          .order('date', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1);
        if (error) throw new Error(dbErrorText(error));
        return data?.[0]?.date?.slice(0, 10) ?? null;
      },
    })),
  });
  const dates = new Map<string, string>();
  cash.forEach((account, index) => {
    const date = results[index]?.data;
    if (date) dates.set(account.id, date);
  });
  return dates;
}

/**
 * credit_card_cycle (Postgres) of one card: cutoff, due date, statement, what is left and the
 * minimum, per currency. Keyed by day because the due countdown changes daily.
 */
export function useCreditCardCycle(cardId: string | null | undefined) {
  const day = toIsoDate(new Date());
  return useQuery({
    queryKey: metricsKeys.cardCycle(cardId ?? '', day),
    enabled: Boolean(cardId),
    queryFn: async (): Promise<CardCycleRow | null> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('credit_card_cycle', {
        p_card_id: cardId as string,
      });
      if (error) throw new Error(dbErrorText(error));
      return ((data as CardCycleRow[] | null) ?? [])[0] ?? null;
    },
  });
}

/**
 * credit_card_cycle of several cards at once (Inicio's "Crédito"), sharing the cache of
 * useCreditCardCycle. Only cards with a cutoff day are asked: without one there is no cycle.
 * The map holds a card once its cycle has loaded (null when Postgres returned none).
 */
export function useCreditCardCycles(cards: { id: string; cutoff_day?: number | null }[]) {
  const day = toIsoDate(new Date());
  const withCutoff = cards.filter((card) => card.cutoff_day != null);
  const results = useQueries({
    queries: withCutoff.map((card) => ({
      queryKey: metricsKeys.cardCycle(card.id, day),
      queryFn: async (): Promise<CardCycleRow | null> => {
        const { data, error } = await getSupabaseBrowserClient().rpc('credit_card_cycle', {
          p_card_id: card.id,
        });
        if (error) throw new Error(dbErrorText(error));
        return ((data as CardCycleRow[] | null) ?? [])[0] ?? null;
      },
    })),
  });
  const cycles = new Map<string, CardCycleRow | null>();
  withCutoff.forEach((card, index) => {
    const result = results[index];
    if (result?.isSuccess) cycles.set(card.id, result.data ?? null);
  });
  return { cycles, isError: results.some((r) => r.isError) };
}

export type CreditHealthRow =Database['public']['Functions']['credit_health']['Returns'][number];

/**
 * credit_health (Postgres, doc 09 H1–H6) in the currency shown: limits and debt of every active
 * card added up at each bank's rate, the % used and the days to the nearest cutoff. With
 * rate_missing the totals are NULL: nothing is mixed or invented here.
 */
export function useCreditHealth(currency: string) {
  const day = toIsoDate(new Date());
  return useQuery({
    queryKey: metricsKeys.creditHealth(currency, day),
    queryFn: async (): Promise<CreditHealthRow | null> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('credit_health', { p_currency: currency });
      if (error) throw new Error(dbErrorText(error));
      return (data ?? [])[0] ?? null;
    },
  });
}

/**
 * DGII rate (a fraction, e.g. 0.002) that the database will apply to a transfer between two
 * accounts, or null when it is exempt (a cash payment, doc 09 P5). The rule lives in Postgres
 * (classify_transfer + transfer_tax_rule); the UI only shows it.
 */
export function useTransferTaxRate(sourceId: string | null, destinationId: string | null) {
  const day = toIsoDate(new Date());
  return useQuery({
    queryKey: metricsKeys.transferTax(sourceId ?? '', destinationId ?? '', day),
    enabled: Boolean(sourceId && destinationId),
    queryFn: async (): Promise<number | null> => {
      const supabase = getSupabaseBrowserClient();
      const { data: kind, error } = await supabase.rpc('classify_transfer', {
        p_type: 'transfer',
        p_description: '',
        p_source: sourceId as string,
        p_destination: destinationId as string,
      });
      if (error) throw new Error(dbErrorText(error));
      if (!kind) return null;
      const { data: rule, error: ruleError } = await supabase.rpc('transfer_tax_rule', {
        p_date: day,
        p_kind: kind,
      });
      if (ruleError) throw new Error(dbErrorText(ruleError));
      const rate = (rule as { rate: number }[] | null)?.[0]?.rate;
      return rate ? Number(rate) : null;
    },
  });
}
