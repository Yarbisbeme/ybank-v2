'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Repeat } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAccounts } from '@/hooks/useCatalogs';
import { detectSwipeAxis, resolveSwipeAction } from '@/lib/review-queue';
import type { UpcomingRow } from '@/lib/schedules';
import { cn } from '@/lib/utils';
import { isKnownDbErrorKey } from '@/shared/i18n/error-lookup';
import { Button, Money, type CurrencyCode } from '@/components/atoms';
import { ScheduleParts } from './ScheduleParts';
import { useRuleText } from './useRuleText';

interface Drag {
  pointerId: number | null;
  startX: number;
  startY: number;
  dx: number;
  axis: 'horizontal' | 'vertical' | null;
  settling: boolean;
}

const IDLE: Drag = { pointerId: null, startX: 0, startY: 0, dx: 0, axis: null, settling: false };

const paramsOf = (raw: unknown): Record<string, string> =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(
        Object.entries(raw as Record<string, unknown>)
          .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
          .map(([k, v]) => [k, String(v)]),
      )
    : {};

interface ScheduledReceiptCardProps {
  row: UpcomingRow;
  index: number;
  total: number;
  today: string;
  reduceMotion: boolean;
  busy: boolean;
  onStep: (delta: number) => void;
  onConfirm: () => void;
  onSkip: () => void;
}

/**
 * A scheduled date in Por revisar: one more receipt in the pile, with «Programado» on top. Swiping
 * right confirms it and left skips it; the buttons do the same (both offer «Deshacer»).
 */
export function ScheduledReceiptCard({
  row,
  index,
  total,
  today,
  reduceMotion,
  busy,
  onStep,
  onConfirm,
  onSkip,
}: ScheduledReceiptCardProps) {
  const t = useTranslations('inbox.scheduled');
  const tr = useTranslations('inbox.receipt');
  const tErr = useTranslations('errors.db');
  const text = useRuleText();
  const { data: accounts = [] } = useAccounts();
  const cardRef = useRef<HTMLElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [drag, setDrag] = useState<Drag>(IDLE);
  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const account = accounts.find((a) => a.id === row.account_id);
  const name = text.name({ description: row.description ?? '', category_id: row.category_id, type: row.type });
  const code = row.reason_code ?? null;
  const reason =
    code && code !== 'missed_day' && isKnownDbErrorKey(code)
      ? (() => {
          try {
            return tErr(code, paramsOf(row.reason_params));
          } catch {
            return t('notRecorded');
          }
        })()
      : row.due_date < today
        ? t('late', { date: text.date(row.due_date) })
        : t('today');

  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || busy) return;
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ ...IDLE, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY });
  };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    if (drag.pointerId !== e.pointerId) return;
    const mx = e.clientX - drag.startX;
    const axis = drag.axis ?? detectSwipeAxis(mx, e.clientY - drag.startY);
    if (!axis) return;
    if (axis === 'vertical') return setDrag(IDLE);
    setDrag((prev) => ({ ...prev, axis, dx: mx }));
  };
  const onEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (drag.pointerId !== e.pointerId) return;
    if (drag.axis !== 'horizontal') return setDrag(IDLE);
    const width = cardRef.current?.offsetWidth ?? 340;
    const action = resolveSwipeAction(drag.dx, width, { allowRight: true });
    if (action === 'right') {
      setDrag({ ...IDLE, dx: width + 36, settling: true });
      timerRef.current = setTimeout(onConfirm, reduceMotion ? 0 : 170);
    } else if (action === 'left') {
      setDrag({ ...IDLE, dx: -(width + 36), settling: true });
      timerRef.current = setTimeout(onSkip, reduceMotion ? 0 : 170);
    } else {
      setDrag({ ...IDLE, settling: true });
    }
  };

  const ratio = Math.min(1, Math.abs(drag.dx) / 96);
  const rot = reduceMotion ? 0 : Math.max(-4, Math.min(4, drag.dx * 0.02));

  return (
    <div className="relative pb-2">
      {total > 1 ? (
        <div
          aria-hidden="true"
          style={{ transform: `scale(${(0.97 + ratio * 0.025).toFixed(3)})` }}
          className="pointer-events-none absolute inset-x-2.5 bottom-0 h-5 rounded-panel border border-line bg-surface opacity-75 origin-bottom transition-transform duration-150"
        />
      ) : null}
      <div className="relative rounded-panel">
        <div
          aria-hidden="true"
          style={{ opacity: Math.abs(drag.dx) > 12 ? 1 : 0 }}
          className="pointer-events-none absolute inset-0 flex items-center justify-between px-5 transition-opacity duration-150"
        >
          <span style={{ opacity: drag.dx > 14 ? ratio : 0 }} className="small font-semibold text-action">
            {t('swipeRight')}
          </span>
          <span style={{ opacity: drag.dx < -14 ? ratio : 0 }} className="small font-semibold text-ink-2">
            {t('swipeLeft')}
          </span>
        </div>

        <article
          ref={cardRef}
          data-testid="review-scheduled"
          data-occurrence-id={row.occurrence_id ?? undefined}
          data-schedule-id={row.schedule_id}
          data-date={row.due_date}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onEnd}
          onPointerCancel={onEnd}
          style={{ transform: `translateX(${drag.dx}px) rotate(${rot}deg)`, opacity: Math.abs(drag.dx) > 180 ? 0 : 1 }}
          className={cn(
            'relative flex flex-col gap-3.5 rounded-panel border border-line-strong bg-surface p-4 sm:p-5 shadow-card touch-pan-y select-none cursor-grab active:cursor-grabbing',
            drag.settling && !reduceMotion && 'transition-[transform,opacity] duration-200',
          )}
        >
          <div className="flex items-center justify-between gap-2 label text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <Repeat size={13} strokeWidth={2} aria-hidden="true" />
              {t('label', { date: text.date(row.due_date) })}
            </span>
            {total > 1 ? (
              <div className="inline-flex items-center gap-1 tabular-nums">
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => onStep(-1)}
                  data-testid="inbox-previous"
                  aria-label={tr('previous')}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  <ChevronLeft size={16} strokeWidth={2} />
                </button>
                <span>{tr('position', { current: index + 1, total })}</span>
                <button
                  type="button"
                  disabled={index === total - 1}
                  onClick={() => onStep(1)}
                  data-testid="inbox-next"
                  aria-label={tr('next')}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                >
                  <ChevronRight size={16} strokeWidth={2} />
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-1">
            <Money value={row.amount} currency={row.currency as CurrencyCode} size="l" tone="default" />
            <h3 className="title-s text-ink">{name}</h3>
            {account ? <p className="small text-ink-2">{account.name}</p> : null}
          </div>

          {row.items && row.items.length > 0 ? (
            <ScheduleParts parts={row.items} currency={row.currency as CurrencyCode} testId="review-scheduled-parts" />
          ) : null}

          <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
            <p className="small text-ink-2" data-testid="review-scheduled-reason" data-reason={code ?? undefined}>
              {reason}
            </p>
            <div className="flex items-center justify-between gap-2">
              <Button size="sm" data-testid="review-scheduled-confirm" disabled={busy} onClick={onConfirm}>
                {t('confirm')}
              </Button>
              <button
                type="button"
                data-testid="review-scheduled-skip"
                disabled={busy}
                onClick={onSkip}
                className="rounded-chip px-2 py-1 small font-medium text-ink-2 hover:bg-surface-sunk hover:text-ink transition-colors duration-150 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                {t('skip')}
              </button>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
