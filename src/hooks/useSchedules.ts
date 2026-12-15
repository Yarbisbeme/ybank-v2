'use client';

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
