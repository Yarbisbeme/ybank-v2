'use client';

import { useMemo } from 'react';
import { keepPreviousData, onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { getSupabaseBrowserClient } from '@/shared/supabase/browser';
import { dbErrorText } from '@/shared/supabase/errors';
import { saveSchedule } from '@/lib/actions/schedules';
import { scheduleKeys } from '@/lib/schedule-keys';
import { transactionKeys } from '@/lib/transaction-keys';
import { accountKeys } from '@/lib/account-keys';
import { metricsKeys } from '@/lib/metrics-keys';
import type { Json } from '@/shared/supabase/database.types';
import { rdDateOf } from '@/lib/rd-date';
import {
  addDays,
  DUE_LOOKBACK_DAYS,
  parseScheduleItems,
  pendingOccurrences,
  UPCOMING_DAYS,
  type ScheduleItem,
  type ScheduleRule,
  type UpcomingRow,
} from '@/lib/schedules';

/**
 * The next dates of a rule being filled in, from the database (schedule_next_dates), so web and
 * mobile always show the same ones. Keeps the previous dates while a change loads: only the dates
 * that change move.
 */
export function useScheduleNextDates(rule: Record<string, unknown> | null) {
  const key = rule ? JSON.stringify(rule) : '';
  return useQuery({
    queryKey: scheduleKeys.nextDates(key),
    enabled: rule !== null,
    placeholderData: keepPreviousData,
    staleTime: 1000 * 60 * 5,
    retry: false,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('schedule_next_dates', {
        p_rule: rule as Json,
        p_count: 5,
      });
      if (error) throw new Error(dbErrorText(error));
      return ((data as string[] | null) ?? []).map((d) => String(d).slice(0, 10));
    },
  });
}

export type SaveSchedulePayload = Parameters<typeof saveSchedule>[0];

/** Saves the rule. On failure the form keeps everything and offers to try again. */
export function useSaveSchedule() {
  const queryClient = useQueryClient();
  const tForm = useTranslations('movementForm');
  return useMutation({
    networkMode: 'always',
    mutationFn: async (payload: SaveSchedulePayload) => {
      if (!onlineManager.isOnline()) throw new Error(tForm('offlineNotSaved'));
      const response = await saveSchedule(payload);
      if (!response.success) throw new Error(response.error);
      return response;
    },
    onSettled: () => {
      // Today's movement may have been recorded with the rule.
      queryClient.invalidateQueries({ queryKey: scheduleKeys.all });
      queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      queryClient.invalidateQueries({ queryKey: accountKeys.all });
      queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },
  });
}

/** A date as the screens read it: numbers as numbers, and its parts read safely. */
const upcomingRow = (r: UpcomingRow): UpcomingRow => ({ ...r, amount: Number(r.amount), items: parseScheduleItems(r.items) });

/** Today in Santo Domingo: the day the engine and upcoming_scheduled count from. */
export function useTodayRd(): string {
  return rdDateOf(new Date().toISOString());
}

/** The person's rules that have not ended, oldest first (read through RLS). */
export function useSchedules() {
  return useQuery({
    queryKey: scheduleKeys.list(),
    staleTime: 1000 * 60,
    queryFn: async (): Promise<ScheduleRule[]> => {
      const { data, error } = await getSupabaseBrowserClient()
        .from('scheduled_transactions')
        .select(
          'id, type, account_id, transfer_to_account_id, amount, category_id, description, tag_ids, mode, frequency, weekdays, month_day, starts_on, ends_on, generate_from, paused_at, pause_reason, ended_at, created_at, items',
        )
        .is('ended_at', null)
        .order('created_at', { ascending: true });
      if (error) throw new Error(dbErrorText(error));
      return (data ?? []).map((r) => ({ ...r, amount: Number(r.amount), items: parseScheduleItems(r.items) }) as ScheduleRule);
    },
  });
}

/** Every date of every active rule from today to UPCOMING_DAYS ahead (upcoming_scheduled). */
export function useUpcomingScheduled(today: string, enabled = true) {
  return useQuery({
    queryKey: scheduleKeys.upcoming(today),
    enabled,
    staleTime: 1000 * 60,
    queryFn: async (): Promise<UpcomingRow[]> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('upcoming_scheduled', {
        p_from: today,
        p_to: addDays(today, UPCOMING_DAYS),
      });
      if (error) throw new Error(dbErrorText(error));
      return ((data ?? []) as UpcomingRow[]).map(upcomingRow);
    },
  });
}

export interface OccurrenceRow {
  id: string;
  due_date: string;
  status: 'pending' | 'recorded' | 'skipped';
  amount: number | null;
  transaction_id: string | null;
}

/** What already happened with one rule, and the dates skipped ahead (newest first). */
export function useScheduleOccurrences(scheduleId: string | null) {
  return useQuery({
    queryKey: scheduleKeys.occurrences(scheduleId ?? ''),
    enabled: scheduleId !== null,
    queryFn: async (): Promise<OccurrenceRow[]> => {
      const { data, error } = await getSupabaseBrowserClient()
        .from('scheduled_occurrences')
        .select('id, due_date, status, amount, transaction_id')
        .eq('schedule_id', scheduleId!)
        .order('due_date', { ascending: false })
        .limit(40);
      if (error) throw new Error(dbErrorText(error));
      return (data ?? []).map((r) => ({ ...r, amount: r.amount === null ? null : Number(r.amount) }) as OccurrenceRow);
    },
  });
}

export interface ScheduleOrigin {
  id: string;
  description: string;
  category_id: string | null;
  type: ScheduleRule['type'];
  frequency: ScheduleRule['frequency'];
  weekdays: ScheduleRule['weekdays'];
  month_day: ScheduleRule['month_day'];
  ended_at: string | null;
}

/** The rule a movement was recorded from, or null when no rule recorded it. */
export function useScheduleOfTransaction(transactionId: string | null) {
  return useQuery({
    queryKey: scheduleKeys.fromTransaction(transactionId ?? ''),
    enabled: transactionId !== null,
    staleTime: 1000 * 60,
    queryFn: async (): Promise<ScheduleOrigin | null> => {
      const supabase = getSupabaseBrowserClient();
      const { data: occurrence, error } = await supabase
        .from('scheduled_occurrences')
        .select('schedule_id')
        .eq('transaction_id', transactionId!)
        .maybeSingle();
      if (error) throw new Error(dbErrorText(error));
      if (!occurrence) return null;
      const { data: rule, error: ruleError } = await supabase
        .from('scheduled_transactions')
        .select('id, description, category_id, type, frequency, weekdays, month_day, ended_at')
        .eq('id', occurrence.schedule_id)
        .maybeSingle();
      if (ruleError) throw new Error(dbErrorText(ruleError));
      return (rule as ScheduleOrigin | null) ?? null;
    },
  });
}

/** Writes on a rule (pause, end, skip a date): refreshes everything that shows its dates. */
function useScheduleWrite<V>(write: (vars: V) => PromiseLike<{ error: { message: string } | null }>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: V) => {
      const { error } = await write(vars);
      if (error) throw new Error(dbErrorText(error as Parameters<typeof dbErrorText>[0]));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: scheduleKeys.all }),
  });
}

export function usePauseSchedule() {
  return useScheduleWrite((v: { id: string; paused: boolean }) =>
    getSupabaseBrowserClient().rpc('pause_schedule', { p_id: v.id, p_paused: v.paused }),
  );
}

export function useEndSchedule() {
  return useScheduleWrite((v: { id: string; ended: boolean }) =>
    getSupabaseBrowserClient().rpc('end_schedule', { p_id: v.id, p_ended: v.ended }),
  );
}

export function useSkipDate() {
  return useScheduleWrite((v: { id: string; date: string; skipped: boolean }) =>
    v.skipped
      ? getSupabaseBrowserClient().rpc('skip_occurrence', { p_schedule: v.id, p_date: v.date })
      : getSupabaseBrowserClient().rpc('unskip_occurrence', { p_schedule: v.id, p_date: v.date }),
  );
}

/**
 * The dates that wait for the person: today's and any older one still pending (Hoy, Por revisar,
 * Inicio's count). Also brings what was recorded today, so a confirmed row keeps its place.
 */
export function useDueScheduled(today: string, enabled = true) {
  return useQuery({
    queryKey: scheduleKeys.due(today),
    enabled,
    staleTime: 1000 * 60,
    queryFn: async (): Promise<UpcomingRow[]> => {
      const { data, error } = await getSupabaseBrowserClient().rpc('upcoming_scheduled', {
        p_from: addDays(today, -DUE_LOOKBACK_DAYS),
        p_to: today,
      });
      if (error) throw new Error(dbErrorText(error));
      return ((data ?? []) as UpcomingRow[]).map(upcomingRow);
    },
  });
}

/** Confirm and undo move money: the balances, the list and the metrics follow. */
function useMoneyWrite<V, R>(write: (vars: V) => PromiseLike<{ data: R | null; error: { message: string } | null }>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (vars: V) => {
      const { data, error } = await write(vars);
      if (error) throw new Error(dbErrorText(error as Parameters<typeof dbErrorText>[0]));
      return data as R;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: scheduleKeys.all });
      void queryClient.invalidateQueries({ queryKey: transactionKeys.all });
      void queryClient.invalidateQueries({ queryKey: accountKeys.all });
      void queryClient.invalidateQueries({ queryKey: metricsKeys.all });
    },
  });
}

/**
 * Records a pending date: with another amount when the person changed it, or, on a split rule,
 * with the parts they changed (the total is their sum). Returns the movement.
 */
export function useConfirmOccurrence() {
  return useMoneyWrite((v: { occurrenceId: string; amount: number | null; items?: ScheduleItem[] | null }) =>
    getSupabaseBrowserClient().rpc('confirm_occurrence', {
      p_occurrence: v.occurrenceId,
      ...(v.items ? { p_items: v.items as unknown as Json } : v.amount === null ? {} : { p_amount: v.amount }),
    }) as unknown as PromiseLike<{ data: string | null; error: { message: string } | null }>,
  );
}

/** «Deshacer» a confirmation: the movement goes, the balance comes back, the date waits again. */
export function useUndoOccurrence() {
  return useMoneyWrite((v: { occurrenceId: string }) =>
    getSupabaseBrowserClient().rpc('undo_occurrence', { p_occurrence: v.occurrenceId }) as unknown as PromiseLike<{
      data: null;
      error: { message: string } | null;
    }>,
  );
}

/** The scheduled dates waiting for the person (Por revisar, Inicio's count, the badges). */
export function usePendingScheduled() {
  const today = useTodayRd();
  const query = useDueScheduled(today);
  const rows = useMemo(() => pendingOccurrences(query.data ?? [], today), [query.data, today]);
  return { ...query, rows, today };
}
