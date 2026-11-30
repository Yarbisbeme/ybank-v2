'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Money, toast, type CurrencyCode } from '@/components/atoms';
import { ConfirmDialog } from '@/components/organisms';
import { parseLocalDate } from '@/components/molecules/date-picker';
import { useAccounts } from '@/hooks/useCatalogs';
import { useDigitAliases, useDismissInboundEmail, usePendingReviews } from '@/hooks/useIngestion';
import { ingestionKeys } from '@/lib/ingestion-keys';
import { prefillFromEvent, reviewItemView, type ReviewEvent } from '@/lib/review-queue';
import { useModalStore } from '@/store/useModalStore';
import { cn } from '@/lib/utils';
import type { TransactionFormData } from '@/types';

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * "Por revisar" (doc 06 §3.3): bank emails the app could not record by itself. Shown at the top
 * of Movimientos only when there is something to do. Each one reads like a movement (amount
 * first) with the reason in one sentence; it is recorded through the movement form, pre-filled.
 */
export default function ReviewQueue() {
  const queryClient = useQueryClient();
  const openModal = useModalStore((s) => s.openModal);
  const { data: rows = [] } = usePendingReviews();
  const { data: accounts = [] } = useAccounts();
  const { data: aliases = [] } = useDigitAliases();
  const dismiss = useDismissInboundEmail();
  const [toDismiss, setToDismiss] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());

  if (rows.length === 0) return null;

  const refreshQueue = () => queryClient.invalidateQueries({ queryKey: ingestionKeys.pending });

  const review = (id: string, event: unknown) => {
    const prefill =
      event && typeof event === 'object' ? prefillFromEvent(event as ReviewEvent, accounts, aliases) : null;
    openModal('transaction', {
      reviewEmailId: id,
      initialData: prefill ? (prefill as unknown as TransactionFormData) : null,
    });
  };

  const confirmDismiss = () => {
    const id = toDismiss;
    if (!id) return;
    dismiss.mutate(id, {
      onSuccess: () => {
        setToDismiss(null);
        // Collapse, then refresh (nothing to wait for without motion).
        if (prefersReducedMotion()) refreshQueue();
        else setLeaving((prev) => new Set(prev).add(id));
      },
      onError: (error) => {
        setToDismiss(null);
        toast.error(error.message);
        refreshQueue();
      },
    });
  };

  const pending = rows.filter((r) => !leaving.has(r.id)).length;

  return (
    <section aria-labelledby="review-queue-title" className="flex flex-col gap-2">
      <h2 id="review-queue-title" className="title-s text-ink">
        Por revisar <span className="text-pending tabular-nums">· {pending}</span>
      </h2>
      <p className="small text-ink-2">Correos de tu banco que no pudimos registrar solos.</p>

      <ul className="flex flex-col border-y border-line">
        {rows.map((row) => {
          const item = reviewItemView(row);
          const date = parseLocalDate(item.date);
          return (
            <li
              key={row.id}
              data-review-id={row.id}
              className={cn('border-b border-line last:border-b-0', leaving.has(row.id) && 'y2-row-collapse')}
              onAnimationEnd={(e) => {
                if (e.target === e.currentTarget && leaving.has(row.id)) refreshQueue();
              }}
            >
              <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <div className="flex items-baseline gap-2 min-w-0">
                    {item.amount !== null ? (
                      <Money
                        value={item.amount}
                        currency={item.currency as CurrencyCode}
                        size="amount"
                        className="font-semibold text-ink shrink-0"
                      />
                    ) : null}
                    <span className="body-strong text-ink truncate">{item.title}</span>
                  </div>
                  <span className="small text-ink-2">
                    {date ? format(date, "d 'de' MMMM", { locale: es }) : item.date} — {item.reason}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button size="sm" variant="secondary" onClick={() => review(row.id, row.event)}>
                    Revisar y registrar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setToDismiss(row.id)}>
                    Descartar
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <ConfirmDialog
        open={toDismiss !== null}
        onClose={() => setToDismiss(null)}
        onConfirm={confirmDismiss}
        title="Descartar este correo"
        description="No se registrará ningún movimiento con este correo. No se puede deshacer."
        confirmLabel="Descartar"
        tone="danger"
        loading={dismiss.isPending}
      />
    </section>
  );
}
