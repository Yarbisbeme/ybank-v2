'use client';

import { useState } from 'react';
import { ChevronDown, Repeat } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAccounts } from '@/hooks/useCatalogs';
import { useConfirmOccurrence, useSkipDate, useUndoOccurrence } from '@/hooks/useSchedules';
import { cn } from '@/lib/utils';
import { isKnownDbErrorKey } from '@/shared/i18n/error-lookup';
import { Button, ChangedValue, Expand, Money, toast, type CurrencyCode } from '@/components/atoms';
import { changedParts, sumParts } from '@/lib/schedules';
import { useDueStore } from '@/store/useDueStore';
import { useRuleText } from './useRuleText';
import { DUE_COLLAPSE_MS, type DueRowView } from './useDueRows';

/** Parses what the person typed («2,500» or «2500.50»); null when it is not a positive amount. */
export function parseAmount(text: string): number | null {
  const value = Number(text.replace(/,/g, '').trim());
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

const reasonParams = (raw: unknown): Record<string, string> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
      .map(([k, v]) => [k, String(v)]),
  );
};

/**
 * «Por confirmar» rows at the top of Hoy (docs/propuestas/movimientos-programados.md §2): a date
 * that asks, in the pending color, with its amount ready to change, «Confirmar» and «Saltar».
 * Confirming turns the row to ink in place; skipping closes it. Both offer «Deshacer».
 */
export function DueRows({ rows, today }: { rows: DueRowView[]; today: string }) {
  return (
    <div data-testid="due-rows" className="flex flex-col">
      {rows.map((view) => (
        <DueRow key={view.row.occurrence_id ?? `${view.row.schedule_id}|${view.row.due_date}`} view={view} today={today} />
      ))}
    </div>
  );
}

function DueRow({ view, today }: { view: DueRowView; today: string }) {
  const t = useTranslations('movements.scheduled.due');
  const tm = useTranslations('movements');
  const tErr = useTranslations('errors.db');
  const text = useRuleText();
  const { data: accounts = [] } = useAccounts();
  const confirm = useConfirmOccurrence();
  const undo = useUndoOccurrence();
  const skip = useSkipDate();
  const store = useDueStore();
  const { row, recorded, motion } = view;
  const occurrenceId = row.occurrence_id!;
  const [amountText, setAmountText] = useState(String(row.amount));
  // A split rule (approved «Regla con desglose»): its items are changed, never a loose total; the
  // total is their sum and follows them.
  const planned = row.items ?? [];
  const split = planned.length > 0;
  const [partTexts, setPartTexts] = useState(() => planned.map((p) => String(p.amount)));
  const [partsOpen, setPartsOpen] = useState(false);
  const parts = split ? changedParts(planned, partTexts) : null;
  const partsInvalid = parts === 'invalid';
  const amount = split ? (partsInvalid ? null : sumParts(partTexts)) : parseAmount(amountText);
  const account = accounts.find((a) => a.id === row.account_id);
  const currency = (row.currency ?? account?.currency ?? 'DOP') as CurrencyCode;
  const name = text.name({ description: row.description ?? '', category_id: row.category_id, type: row.type });

  const reason = (() => {
    const code = row.reason_code;
    if (!code) return row.due_date < today ? t('late', { date: text.date(row.due_date) }) : t('waiting');
    if (code === 'missed_day') return t('late', { date: text.date(row.due_date) });
    if (isKnownDbErrorKey(code)) {
      try {
        return tErr(code, reasonParams(row.reason_params));
      } catch {
        return t('notRecorded');
      }
    }
    return t('notRecorded');
  })();

  const onConfirm = () => {
    if (amount === null) return;
    confirm.mutate(
      split
        ? { occurrenceId, amount: null, items: parts === 'invalid' ? null : parts }
        : { occurrenceId, amount: amount === row.amount ? null : amount },
      {
        onSuccess: (transactionId) => {
          store.confirm({ ...row, amount }, transactionId ?? '');
        },
        onError: (error) => toast.error(t('notSaved'), { description: error.message }),
      },
    );
  };

  const onUndoConfirm = () => {
    undo.mutate(
      { occurrenceId },
      {
        onSuccess: () => store.unconfirm(occurrenceId),
        onError: (error) => toast.error(t('notSaved'), { description: error.message }),
      },
    );
  };

  // Skipping closes this row, so what follows hangs from the promise: callbacks given to mutate()
  // do not run once the row is gone, and «Deshacer» would leave it hidden.
  const onUnskip = async () => {
    try {
      await skip.mutateAsync({ id: row.schedule_id, date: row.due_date, skipped: false });
      store.unskip(occurrenceId);
    } catch (error) {
      toast.error(t('notSaved'), { description: (error as Error).message });
    }
  };

  const onSkip = async () => {
    store.skip(occurrenceId);
    try {
      await skip.mutateAsync({ id: row.schedule_id, date: row.due_date, skipped: true });
      toast(t('skipped', { name }), {
        testId: 'due-skipped',
        action: { label: t('undo'), onClick: () => void onUnskip() },
      });
    } catch (error) {
      store.unskip(occurrenceId);
      toast.error(t('notSaved'), { description: (error as Error).message });
    }
  };

  const busy = confirm.isPending || undo.isPending || skip.isPending;

  return (
    <div
      data-testid="due-row"
      data-occurrence-id={occurrenceId}
      data-schedule-id={row.schedule_id}
      data-date={row.due_date}
      data-state={recorded ? 'recorded' : 'pending'}
      data-motion={motion}
      aria-hidden={motion === 'collapse' || undefined}
      className={cn(
        motion === 'collapse' && 'y2-row-collapse',
        motion === 'enter' && 'y2-row-enter',
        motion === 'highlight' && 'y2-row-highlight',
      )}
      style={motion === 'collapse' ? { animationDuration: `${DUE_COLLAPSE_MS}ms` } : undefined}
    >
      <div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-2.5 md:py-3">
          <span
            aria-hidden="true"
            className={cn(
              'flex h-5 w-5 shrink-0 items-center justify-center transition-colors duration-250 ease-[var(--ease-standard)] motion-reduce:transition-none',
              recorded ? 'text-ink-2' : 'text-pending',
            )}
          >
            <Repeat size={16} strokeWidth={2} />
          </span>

          <div className="min-w-0 flex-1">
            <p className="body-strong text-ink truncate">{name}</p>
            <p
              data-testid="due-reason"
              data-reason={row.reason_code ?? undefined}
              className={cn(
                'small truncate transition-colors duration-250 ease-[var(--ease-standard)] motion-reduce:transition-none',
                recorded ? 'text-ink-2' : 'text-pending font-medium',
              )}
            >
              {recorded ? account?.name ?? '' : `${reason}${account ? ` — ${account.name}` : ''}`}
            </p>
          </div>

          {recorded ? (
            <div className="flex items-center gap-2">
              <Money value={amount ?? row.amount} currency={currency} size="amount" tone={row.type === 'income' ? 'income' : 'default'} sign={row.type === 'income' ? 'positive' : row.type === 'expense' ? 'negative' : 'none'} />
              <Button variant="ghost" size="sm" data-testid="due-undo" disabled={busy} onClick={onUndoConfirm}>
                {t('undo')}
              </Button>
            </div>
          ) : split ? (
            <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
              <button
                type="button"
                data-testid="due-parts-toggle"
                aria-expanded={partsOpen}
                aria-controls={`due-parts-${occurrenceId}`}
                aria-label={t('showParts', { name })}
                onClick={() => setPartsOpen((open) => !open)}
                className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line bg-surface px-2 small text-ink-2 hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                <span data-testid="due-amount" data-amount={amount ?? ''} className="tabular-nums text-ink">
                  <ChangedValue value={amount}>
                    {amount === null ? '—' : <Money value={amount} currency={currency} size="small" tone="default" />}
                  </ChangedValue>
                </span>
                <span>· {tm('items', { count: planned.length })}</span>
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  aria-hidden="true"
                  className={cn('transition-transform duration-150 motion-reduce:transition-none', partsOpen && 'rotate-180')}
                />
              </button>
              <Button variant="ghost" size="sm" data-testid="due-skip" disabled={busy} onClick={onSkip}>
                {t('skip')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-testid="due-confirm"
                disabled={busy || amount === null}
                loading={confirm.isPending}
                loadingLabel={t('confirming')}
                onClick={onConfirm}
              >
                {t('confirm')}
              </Button>
            </div>
          ) : (
            <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
              <label className="sr-only" htmlFor={`due-amount-${occurrenceId}`}>
                {t('amount', { name })}
              </label>
              <span className="inline-flex h-8 items-center gap-1 rounded-control border border-line bg-surface px-2 small text-ink-2 focus-within:border-action">
                {currency}
                <input
                  id={`due-amount-${occurrenceId}`}
                  data-testid="due-amount"
                  inputMode="decimal"
                  value={amountText}
                  onChange={(e) => setAmountText(e.target.value)}
                  aria-invalid={amount === null || undefined}
                  className="w-20 bg-transparent text-right tabular-nums text-ink outline-none"
                />
              </span>
              <Button variant="ghost" size="sm" data-testid="due-skip" disabled={busy} onClick={() => void onSkip()}>
                {t('skip')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                data-testid="due-confirm"
                disabled={busy || amount === null}
                loading={confirm.isPending}
                loadingLabel={t('confirming')}
                onClick={onConfirm}
              >
                {t('confirm')}
              </Button>
            </div>
          )}
        </div>
        {split && !recorded ? (
          <Expand open={partsOpen} testId="due-parts">
            <div id={`due-parts-${occurrenceId}`} className="flex flex-col border-b border-line py-1 pl-8">
              {planned.map((part, i) => {
                const label = part.name.trim() || text.category(part.category_id) || t('noCategory');
                return (
                  <div key={i} data-testid={`due-part-${i}`} className="flex items-center justify-between gap-3 py-1.5">
                    <span className="min-w-0 flex flex-col small">
                      <span className="truncate text-ink">{label}</span>
                      {part.name.trim() ? (
                        <span className="truncate text-ink-2">{text.category(part.category_id) ?? t('noCategory')}</span>
                      ) : null}
                    </span>
                    <label className="sr-only" htmlFor={`due-part-${occurrenceId}-${i}`}>
                      {t('partAmount', { name: label })}
                    </label>
                    <span className="inline-flex h-8 items-center gap-1 rounded-control border border-line bg-surface px-2 small text-ink-2 focus-within:border-action">
                      {currency}
                      <input
                        id={`due-part-${occurrenceId}-${i}`}
                        data-testid={`due-part-amount-${i}`}
                        inputMode="decimal"
                        value={partTexts[i] ?? ''}
                        onChange={(e) => {
                          const next = [...partTexts];
                          next[i] = e.target.value;
                          setPartTexts(next);
                        }}
                        aria-invalid={!(Number(String(partTexts[i] ?? '').replace(/,/g, '')) > 0) || undefined}
                        className="w-20 bg-transparent text-right tabular-nums text-ink outline-none"
                      />
                    </span>
                  </div>
                );
              })}
              {partsInvalid ? (
                <p data-testid="due-parts-invalid" role="status" className="small text-pending py-1">
                  {t('partsInvalid')}
                </p>
              ) : null}
            </div>
          </Expand>
        ) : null}
      </div>
    </div>
  );
}
