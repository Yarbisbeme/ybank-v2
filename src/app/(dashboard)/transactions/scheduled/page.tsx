'use client';

import { Suspense } from 'react';
import { ScheduledList } from '@/components/Scheduled/ScheduledList';

/** Programados, opened from Movimientos (docs/propuestas/movimientos-programados.md §2). */
export default function ScheduledPage() {
  return (
    <Suspense>
      <ScheduledList />
    </Suspense>
  );
}
