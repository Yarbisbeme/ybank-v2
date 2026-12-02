'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Button, Skeleton, toast } from '@/components/atoms';
import { ConfirmDialog, Sheet } from '@/components/organisms';
import { useArchivedAccounts, useDeleteAccount, useReactivateAccount } from '@/hooks/useArchivedAccounts';
import type { ArchivedAccountRow } from '@/lib/archived-accounts';
import { cn } from '@/lib/utils';

/**
 * "Cuentas archivadas" (owner-approved, 2026-12-01). Archived accounts used to vanish with no way
 * back: Cuentas, where their editor opens, no longer shows them. A quiet line on the page (only
 * when there are some) opens a sheet of flat rows with "Reactivar", and "Eliminar" only for an
 * account without movements. archive/reactivate/delete live in Postgres (#145).
 */
export default function ArchivedAccounts() {
  const t = useTranslations('accounts.archived');
  const { data: rows = [] } = useArchivedAccounts();
  const [open, setOpen] = useState(false);

  if (rows.length === 0 && !open) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start inline-flex items-center gap-1.5 small text-ink-2 hover:text-ink rounded-chip cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
      >
        {t('line', { count: rows.length })}
        <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      <ArchivedAccountsSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function ArchivedAccountsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('accounts.archived');
  const tc = useTranslations('common');
  const { data: rows = [], isLoading, isError, refetch } = useArchivedAccounts();
  const [confirming, setConfirming] = useState<ArchivedAccountRow | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const reactivate = useReactivateAccount();
  const remove = useDeleteAccount();

  // Only the row that changed moves: it folds away once the server agreed.
  const fold = (id: string) => setLeaving((prev) => new Set(prev).add(id));
  const setRowError = (id: string, message: string | null) =>
    setErrors((prev) => {
      const next = { ...prev };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  const handleReactivate = (row: ArchivedAccountRow) => {
    setRowError(row.id, null);
    reactivate.mutate(row.id, {
      onSuccess: () => {
        fold(row.id);
        toast.success(t('reactivated', { name: row.name }));
      },
      onError: (error) => setRowError(row.id, error.message),
    });
  };

  const handleDelete = () => {
    const row = confirming;
    if (!row) return;
    setRowError(row.id, null);
    remove.mutate(row.id, {
      onSuccess: () => {
        fold(row.id);
        toast.success(t('deleted', { name: row.name }));
      },
      // The server has the last word (ybank.account_has_movements): its sentence, in the row.
      onError: (error) => setRowError(row.id, error.message),
      onSettled: () => setConfirming(null),
    });
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title={t('title')} description={t('description')} size="md">
        {isLoading ? (
          <div className="flex flex-col gap-3" aria-hidden="true">
            <Skeleton variant="line" className="w-1/2" />
            <Skeleton variant="line" className="w-1/3" />
            <Skeleton variant="line" className="w-2/5 mt-3" />
          </div>
        ) : isError ? (
          <div className="flex flex-col items-start gap-3">
            <p className="body-strong text-ink">{t('loadError')}</p>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              {tc('retry')}
            </Button>
          </div>
        ) : (
          <ul className="-mx-5 -my-4">
            {rows.map((row) => (
              <li
                key={row.id}
                data-archived-account={row.id}
                className={cn('border-b border-line last:border-b-0', leaving.has(row.id) && 'y2-row-collapse')}
              >
                <div className="flex items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="body-strong text-ink truncate">{row.name}</p>
                    <p className="small text-ink-2 truncate">
                      {[
                        row.bankName,
                        row.currencies.length > 1
                          ? t('dual', { first: row.currencies[0], second: row.currencies[1] })
                          : row.currencies[0],
                      ]
                        .filter(Boolean)
                        .join(' — ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {row.canDelete ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={reactivate.isPending || remove.isPending}
                        onClick={() => setConfirming(row)}
                      >
                        {t('delete')}
                      </Button>
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={reactivate.isPending && reactivate.variables === row.id}
                      disabled={reactivate.isPending || remove.isPending}
                      onClick={() => handleReactivate(row)}
                    >
                      {t('reactivate')}
                    </Button>
                  </div>
                </div>
                {errors[row.id] ? (
                  <p role="alert" className="small text-debit px-5 pb-3 -mt-1.5">
                    {errors[row.id]}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Sheet>

      <ConfirmDialog
        open={Boolean(confirming)}
        onClose={() => setConfirming(null)}
        onConfirm={handleDelete}
        title={confirming ? t('deleteTitle', { name: confirming.name }) : ''}
        description={t('deleteBody')}
        confirmLabel={t('delete')}
        tone="danger"
        loading={remove.isPending}
      />
    </>
  );
}
