'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Button, Skeleton, toast } from '@/components/atoms';
import { LiquidCard, Sheet, YCard } from '@/components/organisms';
import { getAccountCardStyle, mapDbPatternToCardShape } from '@/components/organisms/y-card';
import {
  useArchiveAccount,
  useArchivedAccounts,
  useDeleteAccount,
  useReactivateAccount,
  type ArchivedCard,
} from '@/hooks/useArchivedAccounts';
import { cardsOnTheTable } from '@/lib/archived-accounts';
import { nextLiquidMaterial, type LiquidMaterial } from '@/lib/card-liquid';
import { cn } from '@/lib/utils';

/** How long "Deshacer" lasts, and with it the reactivated card in the sheet. */
const UNDO_MS = 4000;
/** y2-row-collapse */
const LEAVE_MS = 200;

/** A card reactivated in this visit: it fills in front of the person, and can be put back. */
interface RevivedCard {
  card: ArchivedCard;
  awake: boolean;
  material: LiquidMaterial;
  /** Still shown although it is no longer archived. */
  kept: boolean;
  leaving: boolean;
}

/**
 * "Cuentas archivadas" (owner-approved; polished after the art-direction exam, 2026-12-01).
 * Archived accounts are shown as the person's own cards, asleep (no colour). Tapping one chooses
 * it; only then its actions appear: "Reactivar" and, for an account without movements, a quiet
 * "Eliminar". Reactivating fills the card with its colour like a liquid (LiquidCard); it stays in the
 * sheet while "Deshacer" lasts, which empties it. Cuentas is up to date from the first moment.
 */
export default function ArchivedAccounts() {
  const t = useTranslations('accounts.archived');
  const { data: cards = [] } = useArchivedAccounts();
  const [open, setOpen] = useState(false);

  // The line's room is always there: it answers late, and Movimientos below must not move.
  return (
    <div className="flex min-h-5">
      {cards.length > 0 ? (
        <button
          type="button"
          data-testid="archived-accounts-open"
          onClick={() => setOpen(true)}
          className="self-start inline-flex items-center gap-1.5 small text-ink-2 hover:text-ink rounded-chip cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          {t('line', { count: cards.length })}
          <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
        </button>
      ) : null}
      <ArchivedCardsSheet open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

function ArchivedCardsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('accounts.archived');
  const tc = useTranslations('common');
  const { data: archived = [], isLoading, isError, refetch } = useArchivedAccounts();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revived, setRevived] = useState<Record<string, RevivedCard>>({});
  const [confirming, setConfirming] = useState<ArchivedCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reactivate = useReactivateAccount();
  const archive = useArchiveAccount();
  const remove = useDeleteAccount();
  const leaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const timers = leaveTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const cards = cardsOnTheTable(
    archived,
    Object.values(revived).filter((r) => r.kept).map((r) => r.card),
  );
  const selected = cards.find((c) => c.id === selectedId) ?? null;
  const isAwake = (id: string) => Boolean(revived[id]?.awake);
  const busy = reactivate.isPending || remove.isPending;

  const update = (id: string, change: Partial<RevivedCard>) =>
    setRevived((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...change } } : prev));

  const later = (id: string, ms: number, run: () => void) => {
    clearTimeout(leaveTimers.current.get(id));
    leaveTimers.current.set(id, setTimeout(run, ms));
  };

  /** Once it can no longer be undone here, the card leaves the sheet: it lives in Cuentas now. */
  const leaveAfterUndo = (id: string) =>
    later(id, UNDO_MS, () => {
      update(id, { leaving: true });
      later(id, LEAVE_MS, () => {
        setRevived((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
        setSelectedId((current) => (current === id ? null : current));
      });
    });

  const close = () => {
    leaveTimers.current.forEach(clearTimeout);
    setRevived({});
    setSelectedId(null);
    setConfirming(null);
    onClose();
  };

  const choose = (id: string) => {
    if (isAwake(id)) return;
    setError(null);
    setConfirming(null);
    setSelectedId((current) => (current === id ? null : id));
  };

  const handleReactivate = (card: ArchivedCard) => {
    setError(null);
    reactivate.mutate(card.id, {
      onSuccess: () => {
        setRevived((prev) => ({
          ...prev,
          [card.id]: { card, awake: true, material: nextLiquidMaterial(), kept: true, leaving: false },
        }));
        leaveAfterUndo(card.id);
        toast.success(t('reactivated', { name: card.name }), {
          testId: 'account-reactivated',
          duration: UNDO_MS,
          action: { label: t('undo'), onClick: () => void handleUndo(card) },
        });
      },
      onError: (e) => setError(e.message),
    });
  };

  const handleUndo = async (card: ArchivedCard) => {
    // Empties at once; if the card already left the sheet, it comes back asleep with the list.
    clearTimeout(leaveTimers.current.get(card.id));
    update(card.id, { awake: false, leaving: false });
    try {
      await archive.mutateAsync(card.id);
      update(card.id, { kept: false });
    } catch {
      // It is still active: say so, and give the card its colour back.
      update(card.id, { awake: true });
      leaveAfterUndo(card.id);
      toast.error(t('undoFailed', { name: card.name }), { testId: 'account-undo-failed' });
    }
  };

  const handleDelete = () => {
    const card = confirming;
    if (!card) return;
    setError(null);
    remove.mutate(card.id, {
      onSuccess: () => {
        setSelectedId(null);
        toast.success(t('deleted', { name: card.name }), { testId: 'account-deleted' });
      },
      // The server has the last word (ybank.account_has_movements): its sentence, under the card.
      onError: (e) => setError(e.message),
      onSettled: () => setConfirming(null),
    });
  };

  return (
    <>
      <Sheet open={open} onClose={close} title={t('title')} description={t('description')} size="md">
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
                  <li key={card.id} className={cn(revived[card.id]?.leaving && 'y2-row-collapse')}>
                    <button
                      type="button"
                      data-archived-account={card.id}
                      aria-pressed={isSelected}
                      aria-disabled={isAwake(card.id) || undefined}
                      aria-label={card.name}
                      onClick={() => choose(card.id)}
                      className={cn(
                        'block w-full rounded-card cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                        isSelected && 'outline-2 outline-offset-2 outline-ink',
                      )}
                    >
                      <LiquidCard
                        className="pointer-events-none"
                        awake={isAwake(card.id)}
                        material={revived[card.id]?.material ?? 'ink'}
                      >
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
                          shape={mapDbPatternToCardShape(account.custom_pattern || account.institution?.card_pattern, account.type)}
                          size="sm"
                        />
                      </LiquidCard>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selected ? (
              <div data-archived-actions={selected.id} className="flex flex-col gap-3 border-t border-line pt-4">
                {confirming?.id === selected.id ? (
                  <div
                    role="group"
                    aria-label={t('deleteTitle', { name: selected.name })}
                    data-archived-confirm={selected.id}
                    className="flex flex-col gap-3"
                  >
                    <div className="min-w-0">
                      <p className="body-strong text-ink">{t('deleteTitle', { name: selected.name })}</p>
                      <p className="small text-ink-2 mt-0.5">{t('deleteBody')}</p>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={remove.isPending}
                        onClick={() => setConfirming(null)}
                      >
                        {tc('cancel')}
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        loading={remove.isPending}
                        onClick={handleDelete}
                      >
                        {t('delete')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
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
                        disabled={busy || isAwake(selected.id)}
                        onClick={() => handleReactivate(selected)}
                      >
                        {t('reactivateNamed', { name: selected.name })}
                      </Button>
                      {selected.canDelete && !isAwake(selected.id) ? (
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
                  </>
                )}
                {error ? (
                  <p role="alert" className="small text-debit">
                    {error}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="small text-ink-2" data-testid="archived-hint" data-kind={cards.length > 0 ? 'choose' : 'none'}>
                {cards.length > 0 ? t('choose') : t('none')}
              </p>
            )}
          </div>
        )}
      </Sheet>
    </>
  );
}
