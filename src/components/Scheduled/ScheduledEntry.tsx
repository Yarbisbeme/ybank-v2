'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Repeat } from 'lucide-react';
import { buttonVariants } from '@/components/atoms';
import { useSchedules } from '@/hooks/useSchedules';
import { cn } from '@/lib/utils';

/**
 * The door to Programados, beside «Conectar correos». It only exists once the person has a rule
 * (approved scenario «sin programaciones: Movimientos se ve como hoy»). Same size as its neighbour,
 * so the header never moves when it arrives.
 */
export function ScheduledEntry() {
  const t = useTranslations('movements.scheduled');
  const { data: rules = [] } = useSchedules();
  if (rules.length === 0) return null;
  return (
    <Link
      href="/transactions/scheduled"
      aria-label={t('entry')}
      title={t('entry')}
      data-testid="scheduled-entry"
      data-count={rules.length}
      className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'h-10 w-10 shrink-0 px-0 sm:w-auto sm:px-3')}
    >
      <Repeat size={16} strokeWidth={2} aria-hidden />
      <span className="hidden sm:inline">{t('entry')}</span>
    </Link>
  );
}
