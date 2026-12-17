'use client';

import { usePendingReviews } from '@/hooks/useIngestion';
import { usePendingScheduled } from '@/hooks/useSchedules';

/**
 * How many things wait in Por revisar: bank emails and scheduled dates to confirm. One number for
 * the badges and Inicio's row, so the two never disagree.
 */
export function useReviewCount() {
  return useReviewCountState().count;
}

/**
 * The same number, and whether both lists have answered (from the device's copy or the server).
 * Until then a zero only means "not known yet", which is not news worth moving the page for.
 */
export function useReviewCountState() {
  const { data: emails, isPending: emailsPending } = usePendingReviews();
  const { rows: scheduled, isPending: scheduledPending } = usePendingScheduled();
  // Settled either way: a list that failed to load still lets the other one show.
  return { count: (emails?.length ?? 0) + scheduled.length, known: !emailsPending && !scheduledPending };
}
