'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, Mail } from 'lucide-react';
import { buttonVariants } from '@/components/atoms';
import { useIngestionArrivals } from '@/hooks/useIngestion';
import { forwardingStatus } from '@/lib/ingestion';
import { cn } from '@/lib/utils';

/**
 * The door to the bank emails setup, next to "Por revisar" on Movimientos (plan step 7): the
 * emails land in this list, so connecting them lives here. Once they arrive it says so.
 */
export function BankEmailsEntry() {
  const t = useTranslations('movements.emails');
  const { data: arrivals = [] } = useIngestionArrivals();
  const isReceiving = forwardingStatus(arrivals).kind === 'receiving';
  const label = isReceiving ? t('receiving') : t('connect');

  // Phones get the icon alone (QA 2026-12-14: "Recibiendo correos" was wider than "Conectar
  // correos", so the row jumped when the arrivals loaded); the words come back from sm up.
  return (
    <Link
      href="/transactions/emails"
      aria-label={label}
      title={label}
      data-testid="bank-emails-entry"
      data-state={isReceiving ? 'receiving' : 'connect'}
      className={cn(
        buttonVariants({ variant: 'secondary', size: 'sm' }),
        'h-10 w-10 shrink-0 px-0 sm:w-auto sm:px-3',
      )}
    >
      {isReceiving ? (
        <Check size={16} strokeWidth={2} aria-hidden className="text-credit" />
      ) : (
        <Mail size={16} strokeWidth={2} aria-hidden />
      )}
      <span className="hidden sm:inline">{label}</span>
    </Link>
  );
}
