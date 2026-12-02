'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Button, Skeleton, toast } from '@/components/atoms';
import { ConfirmDialog, Sheet, YCard } from '@/components/organisms';
import { getAccountCardStyle, mapDbPatternToCardShape } from '@/components/organisms/y-card';
import {
  useArchiveAccount,
  useArchivedAccounts,
  useDeleteAccount,
  useReactivateAccount,
  useRefreshAccounts,
  type ArchivedCard,
} from '@/hooks/useArchivedAccounts';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/utils';

/** Long enough to see the card get its colour back (--duration-base is 250 ms). */
const REVIVE_MS = 650;
const UNDO_MS = 4000;

/**
 * "Cuentas archivadas" (owner-approved; polished after the art-direction exam, 2026-12-01).
 * Archived accounts are shown as the person's own cards, asleep (no colour). Tapping one chooses
 * it; only then its actions appear: "Reactivar" and, for an account without movements, a quiet
 * "Eliminar". Reactivating gives the card its colour back and offers "Deshacer".
 */
export default function ArchivedAccounts() {
  const t = useTranslations('accounts.archived');
  const { data: cards = [] } = useArchivedAccounts();
  const [open, setOpen] = useState(false);

  if (cards.length === 0 && !open) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start inline-flex items-center gap-1.5 small text-ink-2 hover:text-ink rounded-chip cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
      >
        {t('line', { count: cards.length })}
        <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      <ArchivedCardsSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function ArchivedCardsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('accounts.archived');
  const tc = useTranslations('common');
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const { data: cards = [], isLoading, isError, refetch } = useArchivedAccounts();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revived, setRevived] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState<ArchivedCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reactivate = useReactivateAccount();
  const archive = useArchiveAccount();
  const remove = useDeleteAccount();
  const refresh = useRefreshAccounts();
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const selected = cards.find((c) => c.id === selectedId) ?? null;
  const busy = reactivate.isPending || remove.isPending;

  const choose = (id: string) => {
    setError(null);
    setSelectedId((current) => (current === id ? null : id));
  };

  const handleReactivate = (card: ArchivedCard) => {
    setError(null);
    reactivate.mutate(card.id, {
      onSuccess: () => {
        // The card gets its colour back first, then leaves the sheet for Cuentas.
        setRevived((prev) => new Set(prev).add(card.id));
        timers.current.push(
          setTimeout(
            () => {
              setSelectedId(null);
              refresh();
            },
            reduceMotion ? 0 : REVIVE_MS,
          ),
        );
        toast.success(t('reactivated', { name: card.name }), {
          duration: UNDO_MS,
          action: {
            label: t('undo'),
            onClick: () => {
              setRevived((prev) => {
                const next = new Set(prev);
                next.delete(card.id);
                return next;
              });
              archive.mutate(card.id);
            },
          },
        });
      },
      onError: (e) => setError(e.message),
    });
  };

  const handleDelete = () => {
    const card = confirming;
    if (!card) return;
    setError(null);
    remove.mutate(card.id, {
      onSuccess: () => {
        setSelectedId(null);
        toast.success(t('deleted', { name: card.name }));
      },
      // The server has the last word (ybank.account_has_movements): its sentence, under the card.
      onError: (e) => setError(e.message),
      onSettled: () => setConfirming(null),
    });
  };

  return (
    <>
      <Sheet open={open} onClose={onClose} title={t('title')} description={t('description')} size="md">
        {isLoading ? (
          <div className="grid grid-cols-2 gap-3" aria-hidden="true">
            <Skeleton variant="card" />
            <Skeleton variant="card" />
          </div>
        ) : isError ? (
          <div className="flex flex-col items-start gap-3">
            <p className="body-strong text-ink">{t('loadError')}</p>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              {tc('retry')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <ul className="grid grid-cols-2 gap-3">
              {cards.map((card) => {
                const account = card.account;
                const isSelected = card.id === selectedId;
                return (
                  <li key={card.id}>
                    <button
                      type="button"
                      data-archived-account={card.id}
                      aria-pressed={isSelected}
                      aria-label={card.name}
                      onClick={() => choose(card.id)}
                      className={cn(
                        'block w-full rounded-card cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                        isSelected && 'outline-2 outline-offset-2 outline-ink',
                      )}
                    >
                      <div className="y2-card-dormancy pointer-events-none" data-dormant={!revived.has(card.id)}>
                        <YCard
                          name={account.name}
                          balance={account.current_balance}
                          creditLimit={account.credit_limit}
                          currency={account.currency}
                          accountType={account.type}
                          bankName={account.institution?.name}
                          bankLogoUrl={account.institution?.logo_url}
                          last4={account.last_4_digits}
                          color={account.color || account.institution?.brand_color_primary}
                          {...getAccountCardStyle(account)}
                          shape={mapDbPatternToCardShape(account.custom_pattern || account.institution?.card_pattern)}
                          size="sm"
                        />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selected ? (
              <div data-archived-actions={selected.id} className="flex flex-col gap-3 border-t border-line pt-4">
                <div className="min-w-0">
                  <p className="body-strong text-ink truncate">{selected.name}</p>
                  <p className="small text-ink-2 truncate">
                    {[
                      selected.bankName,
                      selected.currencies.length > 1
                        ? t('dual', { first: selected.currencies[0], second: selected.currencies[1] })
                        : selected.currencies[0],
                    ]
                      .filter(Boolean)
                      .join(' — ')}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={reactivate.isPending}
                    disabled={busy || revived.has(selected.id)}
                    onClick={() => handleReactivate(selected)}
                  >
                    {t('reactivateNamed', { name: selected.name })}
                  </Button>
                  {selected.canDelete ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirming(selected)}
                      className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink cursor-pointer rounded-chip disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                    >
                      {t('delete')}
                    </button>
                  ) : null}
                </div>
                {error ? (
                  <p role="alert" className="small text-debit">
                    {error}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="small text-ink-2">{t('choose')}</p>
            )}
          </div>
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
