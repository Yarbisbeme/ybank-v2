'use client';

import { usePendingReviews } from '@/hooks/useIngestion';
import { usePendingScheduled } from '@/hooks/useSchedules';

/**
 * How many things wait in Por revisar: bank emails and scheduled dates to confirm. One number for
 * the badges and Inicio's row, so the two never disagree.
 */
export function useReviewCount() {
  const { data: emails = [] } = usePendingReviews();
  const { rows: scheduled } = usePendingScheduled();
  return emails.length + scheduled.length;
}
