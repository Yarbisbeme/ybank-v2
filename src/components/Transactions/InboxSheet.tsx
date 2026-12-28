'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, CreditCard } from 'lucide-react';
import { AchievementBadge, Button, Money, Skeleton, TOUCH_AREA, YMark, toast, type CurrencyCode } from '@/components/atoms';
import { Field, SearchSelect } from '@/components/molecules';
import { Sheet } from '@/components/organisms';
import { useAccounts, useInstitutions } from '@/hooks/useCatalogs';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  useDigitAliases,
  useDismissInboundEmail,
  useInboxMatches,
  usePendingReviews,
  useRetryInboundEmail,
  useSaveAccountCard,
} from '@/hooks/useIngestion';
import { useReactivateAccount } from '@/hooks/useArchivedAccounts';
import { useConfirmOccurrence, usePendingScheduled, useSkipDate, useUndoOccurrence } from '@/hooks/useSchedules';
import { ScheduledReceiptCard } from '@/components/Scheduled/ScheduledReceiptCard';
import { useRuleText } from '@/components/Scheduled/useRuleText';
import type { UpcomingRow } from '@/lib/schedules';
import { StatementCardMark } from '@/components/statements/StatementCardMark';
import { canReadStatementFrom } from '@/features/statements/core/mail-statement';
import { rdDateOf } from '@/lib/rd-date';
import { missingAccountOffer, type MissingAccountOffer } from '@/lib/missing-account-offer';
import { cardLinkChoice, type CardLinkChoice } from '@/lib/card-link';
import { ingestionKeys } from '@/lib/ingestion-keys';
import { withAnswered, withoutPairedOutgoing, type AnsweredNotice } from '@/lib/inbox-matches';
import {
  canAnnotateNotice,
  detectSwipeAxis,
  otherIncomePrefill,
  ownAccountConfirmation,
  ownTransferConfirmation,
  partitionReviewRows,
  prefillFromEvent,
  receiptSign,
  resolveSwipeAction,
  reviewItemView,
  transferDestinationConfirmation,
  type OwnTransferConfirmation,
  type ReviewEvent,
  type ReviewItemView,
  type ReviewReason,
  type ReviewRow,
} from '@/lib/review-queue';
import { errorTestId } from '@/i18n/use-error-text';
import { CATALOGS } from '@/shared/i18n/catalogs';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { cn } from '@/lib/utils';
import { useInboxStore } from '@/store/useInboxStore';
import { AlreadyRecordedCard } from './AlreadyRecordedCard';
import { InboxStepper } from './InboxStepper';
import { TransferPairCard } from './TransferPairCard';
import { useModalStore } from '@/store/useModalStore';
import { useYBankStore } from '@/store/useYBankStore';
import type { TransactionFormData } from '@/types';
import { OwnAccountCard } from './OwnAccountCard';
import { OwnTransferCard } from './OwnTransferCard';
import { TransferDestinationCard } from './TransferDestinationCard';
import { InboundEmailView, ViewEmailButton, ViewEmailProvider, useViewEmail, useViewEmailState } from './InboundEmailView';

const DISMISS_UNDO_MS = 2800;

interface DragState {
  pointerId: number | null;
  startX: number;
  startY: number;
  dx: number;
  axis: 'horizontal' | 'vertical' | null;
  settling: boolean;
}

const IDLE_DRAG: DragState = {
  pointerId: null,
  startX: 0,
  startY: 0,
  dx: 0,
  axis: null,
  settling: false,
};

// Every language has the same reasons (catalog test); the Spanish ones list them.
type ReasonKey = keyof typeof CATALOGS.es.inbox.reasons;
const isReasonKey = (code: string | null): code is ReasonKey =>
  code !== null && Object.prototype.hasOwnProperty.call(CATALOGS.es.inbox.reasons, code);

/** Why an email is here, in the app's language; the DB's own text when the code is new to us. */
function useReasonText() {
  const t = useTranslations('inbox.reasons');
  return (reason: ReviewReason) =>
    isReasonKey(reason.code) ? t(reason.code, reason.params as never) : reason.text;
}

function useShortDate() {
  const locale = useLocale() as Locale;
  return (isoDate: string) => shortDate(isoDate, locale);
}

const itemTitle = (item: ReviewItemView, fallback: string) => item.title ?? fallback;

interface ReceiptCardProps {
  row: ReviewRow;
  item: ReviewItemView;
  index: number;
  total: number;
  reduceMotion: boolean;
  onStep: (delta: number) => void;
  onReview: () => void;
  onDismiss: () => void;
  /** The account the email names is not active: reactivate or create it, then record (Buzón). */
  offer?: MissingAccountOffer | null;
  offerBusy?: boolean;
  onOffer?: () => void;
  /** The digits are a debit card's: the accounts it can be linked to (Buzón, owner 2026-12-27). */
  cardLink?: CardLinkChoice | null;
  onLinkCard?: (accountId: string) => void;
  onCreateWithCard?: () => void;
}

interface CardLinkPanelProps {
  emailId: string;
  last4: string;
  currency: string;
  choice: CardLinkChoice;
  busy: boolean;
  onLink: (accountId: string) => void;
  onCreateWithCard: () => void;
  onBack: () => void;
}

/**
 * "¿De qué cuenta es la tarjeta?": inside the same receipt (one layer), the person picks the
 * savings or checking account the card belongs to. Linking makes the digits that account's debit
 * card, so this email and the next ones with them are recorded there.
 */
function CardLinkPanel({ emailId, last4, currency, choice, busy, onLink, onCreateWithCard, onBack }: CardLinkPanelProps) {
  const t = useTranslations('inbox.missingAccount');
  const [accountId, setAccountId] = useState(choice.suggestedId ?? '');
  const chosen = choice.targets.find((target) => target.accountId === accountId) ?? null;
  const hasTargets = choice.targets.length > 0;
  const options = choice.targets.map((target) => ({
    id: target.accountId,
    label: target.name,
    subLabel: [target.bankName, target.currentCard ? `•••• ${target.currentCard}` : null].filter(Boolean).join(' '),
    color: target.color,
  }));
  const fieldId = `inbox-link-card-account-${emailId}`;

  return (
    <div data-testid="inbox-link-card" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <p className="body-strong text-ink" data-testid="inbox-link-card-question">
          {t('linkQuestion', { last4 })}
        </p>
        <p className="small text-ink-2">{t('linkBody')}</p>
      </div>

      {hasTargets ? (
        <Field label={t('linkAccount')} htmlFor={fieldId}>
          <SearchSelect
            id={fieldId}
            options={options}
            value={accountId}
            onChange={setAccountId}
            placeholder={t('linkChoose')}
            disabled={busy}
          />
        </Field>
      ) : (
        <p className="small text-ink-2" data-testid="inbox-link-card-none">
          {t('linkNone', { currency })}
        </p>
      )}

      {chosen?.currentCard ? (
        <p className="small text-ink-2" data-testid="inbox-link-card-replaces">
          {t('linkReplaces', { name: chosen.name, old: chosen.currentCard })}
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        {hasTargets ? (
          <Button
            variant="primary"
            size="sm"
            data-testid="inbox-link-card-confirm"
            disabled={!accountId || busy}
            loading={busy}
            loadingLabel={t('busy')}
            onClick={() => onLink(accountId)}
          >
            {t('linkConfirm')}
          </Button>
        ) : (
          <Button variant="primary" size="sm" data-testid="inbox-link-card-new" onClick={onCreateWithCard}>
            {t('linkNew')}
          </Button>
        )}
        <button type="button" data-testid="inbox-link-card-back" disabled={busy} onClick={onBack} className={QUIET_ACTION}>
          {t('linkBack')}
        </button>
      </div>

      {hasTargets ? (
        <Button
          variant="secondary"
          size="sm"
          data-testid="inbox-link-card-new"
          disabled={busy}
          onClick={onCreateWithCard}
          className="w-full sm:w-auto sm:self-start"
        >
          {t('linkNew')}
        </Button>
      ) : null}
    </div>
  );
}

function ReceiptCard({
  row,
  item,
  index,
  total,
  reduceMotion,
  onStep,
  onReview,
  onDismiss,
  offer = null,
  offerBusy = false,
  onOffer,
  cardLink = null,
  onLinkCard,
  onCreateWithCard,
}: ReceiptCardProps) {
  const t = useTranslations('inbox');
  const reasonText = useReasonText();
  const formatShortDate = useShortDate();
  const cardRef = useRef<HTMLElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [drag, setDrag] = useState<DragState>(IDLE_DRAG);
  const [linking, setLinking] = useState(false);
  const linkable = offer?.kind === 'create' && offer.last4 && cardLink && onLinkCard && onCreateWithCard ? offer : null;

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    // Choosing an account is a decision about where money goes: the receipt does not swipe away meanwhile.
    if (linking) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, select')) return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      axis: null,
      settling: false,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (drag.pointerId !== e.pointerId) return;
    const mx = e.clientX - drag.startX;
    const my = e.clientY - drag.startY;
    const nextAxis = drag.axis ?? detectSwipeAxis(mx, my);
    if (!nextAxis) return;
    if (nextAxis === 'vertical') {
      setDrag(IDLE_DRAG);
      return;
    }
    setDrag((prev) => ({ ...prev, axis: 'horizontal', dx: mx }));
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (drag.pointerId !== e.pointerId) return;
    if (drag.axis !== 'horizontal') {
      setDrag(IDLE_DRAG);
      return;
    }
    const width = cardRef.current?.offsetWidth ?? 340;
    const action = resolveSwipeAction(drag.dx, width, { allowRight: true });
    if (action === 'right') {
      setDrag({ ...IDLE_DRAG, settling: true });
      timerRef.current = setTimeout(onReview, reduceMotion ? 0 : 120);
    } else if (action === 'left') {
      setDrag({ ...IDLE_DRAG, dx: -(width + 36), settling: true });
      timerRef.current = setTimeout(onDismiss, reduceMotion ? 0 : 170);
    } else {
      setDrag({ ...IDLE_DRAG, settling: true });
    }
  };

  const ratio = Math.min(1, Math.abs(drag.dx) / 96);
  const rotDeg = reduceMotion ? 0 : Math.max(-4, Math.min(4, drag.dx * 0.02));
  const peekScale = 0.97 + ratio * 0.025;

  return (
    <div className="relative pb-2">
      {total > 1 ? (
        <div
          aria-hidden="true"
          style={{ transform: `scale(${peekScale.toFixed(3)})` }}
          className="pointer-events-none absolute inset-x-2.5 bottom-0 h-5 rounded-panel border border-line bg-surface opacity-75 origin-bottom transition-transform duration-150"
        />
      ) : null}

      <div className="relative rounded-panel">
        <div
          aria-hidden="true"
          style={{ opacity: Math.abs(drag.dx) > 12 ? 1 : 0 }}
          className="pointer-events-none absolute inset-0 flex items-center justify-between px-5 transition-opacity duration-150"
        >
          <span
            style={{ opacity: drag.dx > 14 ? ratio : 0 }}
            className="small font-semibold text-action"
          >
            {t('receipt.swipeRight')}
          </span>
          <span
            style={{ opacity: drag.dx < -14 ? ratio : 0 }}
            className="small font-semibold text-ink-2"
          >
            {t('receipt.swipeLeft')}
          </span>
        </div>

        <article
          ref={cardRef}
          data-review-id={row.id}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          style={{
            transform: `translateX(${drag.dx}px) rotate(${rotDeg}deg)`,
            opacity: drag.dx < -180 ? 0 : 1,
          }}
          className={cn(
            'relative flex flex-col gap-3.5 rounded-panel border border-line-strong bg-surface p-4 sm:p-5 shadow-card touch-pan-y select-none cursor-grab active:cursor-grabbing',
            drag.settling && !reduceMotion && 'transition-[transform,opacity] duration-200',
          )}
        >
          <div className="flex items-center justify-between gap-2 label text-ink-2">
            <span className="inline-flex items-baseline gap-2">
              {formatShortDate(item.date)}
              <ViewEmailButton emailId={row.id} />
            </span>
            {total > 1 ? (
              <div className="inline-flex items-center gap-1 tabular-nums">
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() => onStep(-1)}
                  data-testid="inbox-previous" aria-label={t('receipt.previous')}
                  className={cn(
                    TOUCH_AREA,
                    'relative inline-flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                  )}
                >
                  <ChevronLeft size={16} strokeWidth={2} />
                </button>
                <span>
                  {t('receipt.position', { current: index + 1, total })}
                </span>
                <button
                  type="button"
                  disabled={index === total - 1}
                  onClick={() => onStep(1)}
                  data-testid="inbox-next" aria-label={t('receipt.next')}
                  className={cn(
                    TOUCH_AREA,
                    'relative inline-flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                  )}
                >
                  <ChevronRight size={16} strokeWidth={2} />
                </button>
              </div>
            ) : (
              <span>{t('receipt.label')}</span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            {item.amount !== null ? (
              <span data-testid="inbox-receipt-amount" data-sign={receiptSign(item.type)}>
                <Money
                  value={item.amount}
                  currency={item.currency as CurrencyCode}
                  size="l"
                  tone={item.type === 'income' ? 'income' : 'default'}
                  sign={receiptSign(item.type)}
                />
              </span>
            ) : null}
            <h3 className="title-s text-ink">{itemTitle(item, t('fallbackTitle'))}</h3>
          </div>

          <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
            <p className="small text-ink-2" data-testid="review-reason" data-reason={item.reason.code ?? undefined}>
              {reasonText(item.reason)}
            </p>

            {linkable && linking && cardLink ? (
              <CardLinkPanel
                emailId={row.id}
                last4={linkable.last4 ?? ''}
                currency={linkable.currency}
                choice={cardLink}
                busy={offerBusy}
                onLink={(accountId) => onLinkCard?.(accountId)}
                onCreateWithCard={() => onCreateWithCard?.()}
                onBack={() => setLinking(false)}
              />
            ) : (
              <>
                {offer ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid="inbox-missing-account-action"
                      data-offer={offer.kind}
                      loading={offerBusy}
                      loadingLabel={t('missingAccount.busy')}
                      onClick={onOffer}
                      className="w-full sm:w-auto sm:self-start"
                    >
                      {offer.kind === 'create'
                        ? offer.last4
                          ? t('missingAccount.create', { bank: offer.bankName, last4: offer.last4 })
                          : t('missingAccount.createNoDigits', { bank: offer.bankName })
                        : offer.kind === 'reactivate'
                          ? t('missingAccount.reactivate', { name: offer.accountName })
                          : t('missingAccount.retry', { name: offer.accountName })}
                    </Button>
                    {linkable ? (
                      // The other answer to the same question: a button of its own, second to the blue one.
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid="inbox-link-card-start"
                        disabled={offerBusy}
                        onClick={() => setLinking(true)}
                        // The icon goes through leftIcon: inside the label span an svg (display: block)
                        // sat on its own line above the text (owner's screenshot, 28 dic).
                        leftIcon={<CreditCard size={14} strokeWidth={2} aria-hidden="true" />}
                        className="w-full sm:w-auto sm:self-start"
                      >
                        {t('missingAccount.linkStart')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex items-center justify-between gap-2">
                  <Button variant={offer ? 'ghost' : 'primary'} size="sm" data-testid="inbox-review" onClick={onReview}>
                    {t('receipt.review')}
                  </Button>
                  <button
                    type="button"
                    data-testid="inbox-dismiss"
                    onClick={onDismiss}
                    className={QUIET_ACTION}
                  >
                    {t('receipt.dismiss')}
                  </button>
                </div>
              </>
            )}
          </div>
        </article>
      </div>
    </div>
  );
}

interface PlainNoteRowProps {
  row: ReviewRow;
  item: ReviewItemView;
  allowManual: boolean;
  reduceMotion: boolean;
  onManual: () => void;
  onDismiss: () => void;
}

/**
 * A hairline row of the Buzón that swipes: left removes it, right (when allowed) opens the movement
 * form. Shared by the bank notes and the statements by email.
 */
function useSwipeRow({
  wrapRef,
  allowRight,
  reduceMotion,
  onLeft,
  onRight,
}: {
  wrapRef: React.RefObject<HTMLDivElement | null>;
  allowRight: boolean;
  reduceMotion: boolean;
  onLeft: () => void;
  onRight?: () => void;
}) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [drag, setDrag] = useState<DragState>(IDLE_DRAG);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a')) return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      axis: null,
      settling: false,
    });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.pointerId !== e.pointerId) return;
    const mx = e.clientX - drag.startX;
    const my = e.clientY - drag.startY;
    const nextAxis = drag.axis ?? detectSwipeAxis(mx, my);
    if (!nextAxis) return;
    if (nextAxis === 'vertical') {
      setDrag(IDLE_DRAG);
      return;
    }
    const clampedDx = mx > 0 && !allowRight ? mx * 0.16 : mx;
    setDrag((prev) => ({ ...prev, axis: 'horizontal', dx: clampedDx }));
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.pointerId !== e.pointerId) return;
    if (drag.axis !== 'horizontal') {
      setDrag(IDLE_DRAG);
      return;
    }
    const width = wrapRef.current?.offsetWidth ?? 360;
    const action = resolveSwipeAction(drag.dx, width, { allowRight });
    if (action === 'left') {
      setDrag({ ...IDLE_DRAG, dx: -width, settling: true });
      timerRef.current = setTimeout(onLeft, reduceMotion ? 0 : 170);
    } else if (action === 'right' && onRight) {
      setDrag({ ...IDLE_DRAG, settling: true });
      timerRef.current = setTimeout(onRight, reduceMotion ? 0 : 120);
    } else {
      setDrag({ ...IDLE_DRAG, settling: true });
    }
  };

  return {
    ratio: Math.min(1, Math.abs(drag.dx) / 90),
    showRightRail: drag.dx < -6,
    showLeftRail: drag.dx > 6 && allowRight,
    surface: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      style: { transform: `translateX(${drag.dx}px)` },
    },
    settlingClass: drag.settling && !reduceMotion ? 'transition-transform duration-200' : undefined,
  };
}

const ROW_SURFACE =
  'relative flex bg-canvas px-5 py-3.5 touch-pan-y select-none cursor-grab active:cursor-grabbing';
const TITLE_LINK =
  'text-left underline decoration-dotted decoration-line-strong underline-offset-2 hover:decoration-solid hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';
const QUIET_ACTION = cn(
  TOUCH_AREA,
  'relative small font-medium text-ink-2 hover:text-ink hover:bg-surface-sunk rounded-chip px-2 py-1 transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
);

function PlainNoteRow({
  row,
  item,
  allowManual,
  reduceMotion,
  onManual,
  onDismiss,
}: PlainNoteRowProps) {
  const t = useTranslations('inbox');
  const view = useViewEmail();
  const reasonText = useReasonText();
  const formatShortDate = useShortDate();
  const wrapRef = useRef<HTMLDivElement>(null);
  const swipe = useSwipeRow({ wrapRef, allowRight: allowManual, reduceMotion, onLeft: onDismiss, onRight: onManual });
  const dateLabel = formatShortDate(item.date);

  return (
    <div
      ref={wrapRef}
      data-review-id={row.id}
      className="relative overflow-hidden border-t border-line last:border-b"
    >
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 flex items-center justify-between px-5 small font-semibold',
          swipe.showRightRail && 'bg-surface-sunk text-ink',
          swipe.showLeftRail && 'bg-action text-action-ink',
        )}
      >
        <span style={{ opacity: swipe.showLeftRail ? swipe.ratio : 0 }}>{t('note.swipeAnnotate')}</span>
        <span style={{ opacity: swipe.showRightRail ? swipe.ratio : 0 }}>
          {allowManual ? t('note.swipeRemove') : t('note.swipeDone')}
        </span>
      </div>

      <div {...swipe.surface} className={cn(ROW_SURFACE, 'items-baseline justify-between gap-3', swipe.settlingClass)}>
        <div className="min-w-0">
          <p className="small text-ink">
            {/* The notice is the email: its title opens it (no extra "Ver correo" line per row). */}
            {view ? (
              <button
                type="button"
                onClick={() => view.open(row.id)}
                onPointerDown={(event) => event.stopPropagation()}
                aria-label={t('viewEmailOf', { title: itemTitle(item, t('fallbackTitle')) })}
                // Same quiet underline as "Ver correo": on touch there is no hover to hint it opens.
                className={TITLE_LINK}
              >
                {itemTitle(item, t('fallbackTitle'))}
              </button>
            ) : (
              itemTitle(item, t('fallbackTitle'))
            )}
            {item.amount !== null ? (
              <span className="text-ink-2 tabular-nums">
                {' '}
                · {item.currency} {item.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            ) : null}
          </p>
          <p className="label text-ink-2 mt-0.5" data-testid="review-reason" data-reason={item.reason.code ?? undefined}>
            {dateLabel} · {reasonText(item.reason)}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {allowManual ? (
            <button
              type="button"
              onClick={onManual}
              data-testid="inbox-note-annotate"
              className={cn(
                TOUCH_AREA,
                'relative small font-medium text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink transition-colors cursor-pointer rounded-chip px-1 py-0.5 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              )}
            >
              {t('note.annotate')}
            </button>
          ) : null}
          <button type="button" onClick={onDismiss} className={QUIET_ACTION}>
            {allowManual ? t('note.remove') : t('note.done')}
          </button>
        </div>
      </div>
    </div>
  );
}

interface StatementNoteRowProps {
  row: ReviewRow;
  bank: { name: string; color: string | null } | null;
  reduceMotion: boolean;
  onReview: () => void;
  onDismiss: () => void;
}

/**
 * A statement that arrived by email (phase F, owner 2026-12-10, maqueta estados-fase-f): an
 * envelope of its bank, not a note. «Revisar estado» opens it in Importar; nothing is downloaded
 * until then. On a phone it is removed by swiping (owner: «Descartar» would push the button down);
 * the button stays for screen readers and on wider screens.
 */
function StatementNoteRow({ row, bank, reduceMotion, onReview, onDismiss }: StatementNoteRowProps) {
  const t = useTranslations('inbox');
  const view = useViewEmail();
  const formatShortDate = useShortDate();
  const wrapRef = useRef<HTMLDivElement>(null);
  const swipe = useSwipeRow({ wrapRef, allowRight: false, reduceMotion, onLeft: onDismiss });
  const readable = canReadStatementFrom(row.bank_id);
  const bankName = bank?.name ?? t('statement.yourBank');

  return (
    <div
      ref={wrapRef}
      data-review-id={row.id}
      data-testid="inbox-statement"
      data-readable={readable ? 'true' : 'false'}
      className="relative overflow-hidden border-t border-line last:border-b"
    >
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 flex items-center justify-end px-5 small font-semibold',
          swipe.showRightRail && 'bg-surface-sunk text-ink',
        )}
      >
        <span style={{ opacity: swipe.showRightRail ? swipe.ratio : 0 }}>{t('statement.swipeDismiss')}</span>
      </div>

      <div {...swipe.surface} className={cn(ROW_SURFACE, 'items-center gap-3', swipe.settlingClass)}>
        <StatementCardMark color={bank?.color} />
        <div className="min-w-0 flex-1">
          <p className="small font-medium text-ink truncate">
            {view ? (
              <button
                type="button"
                onClick={() => view.open(row.id)}
                onPointerDown={(event) => event.stopPropagation()}
                aria-label={t('statement.viewEmail', { bank: bankName })}
                className={TITLE_LINK}
              >
                {bankName}
              </button>
            ) : (
              bankName
            )}
          </p>
          <p className="label text-ink-2 mt-0.5">
            {readable
              ? t('statement.arrived', { date: formatShortDate(rdDateOf(row.received_at)) })
              : t('statement.cannotRead')}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {readable ? (
            <Button size="sm" data-testid="inbox-review-statement" onClick={onReview}>
              {t('statement.review')}
            </Button>
          ) : null}
          <button
            type="button"
            data-testid="inbox-dismiss-statement"
            onClick={onDismiss}
            className={cn(QUIET_ACTION, 'sr-only md:not-sr-only')}
          >
            {t('statement.dismiss')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Global YBank 2.0 Buzón (`Sheet` drawer on desktop, bottom sheet on mobile):
 * stacked tactile receipts for draft emails + edge-to-edge hairline notes for
 * informative notices + animated two-leaf YMark Inbox Zero celebration.
 */
export default function InboxSheet() {
  const t = useTranslations('inbox');
  const queryClient = useQueryClient();
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const isOpen = useInboxStore((s) => s.isOpen);
  const closeInbox = useInboxStore((s) => s.closeInbox);
  const another = useInboxStore((s) => s.another);
  const markAnother = useInboxStore((s) => s.markAnother);
  const accountFor = useInboxStore((s) => s.accountFor);
  const focusId = useInboxStore((s) => s.focusId);
  const clearFocus = useInboxStore((s) => s.clearFocus);
  const [answered, setAnswered] = useState<AnsweredNotice | null>(null);
  const openModal = useModalStore((s) => s.openModal);
  const reactivateAccount = useReactivateAccount();
  const retryEmail = useRetryInboundEmail();
  const saveCard = useSaveAccountCard();
  const [offerBusyId, setOfferBusyId] = useState<string | null>(null);
  const viewEmail = useViewEmailState();
  const closeEmail = viewEmail.close;

  const { data: rows = [], isSuccess: rowsReady } = usePendingReviews();
  const { rows: scheduledRows, today } = usePendingScheduled();
  const confirmScheduled = useConfirmOccurrence();
  const undoScheduled = useUndoOccurrence();
  const skipScheduled = useSkipDate();
  const ruleText = useRuleText();
  const { data: accounts = [] } = useAccounts();
  const { data: aliases = [] } = useDigitAliases();
  const { data: institutions = [] } = useInstitutions();
  const router = useRouter();
  // Dollar card payments made from pesos are filled in at this rate (see prefillFromEvent).
  const appRate = useYBankStore((s) => s.preferredRate?.rate ?? null);
  const dismiss = useDismissInboundEmail();

  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());
  const [deckIndex, setDeckIndex] = useState(0);
  const [justCleared, setJustCleared] = useState(false);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const refreshQueue = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ingestionKeys.pending });
  }, [queryClient]);

  const commitDismiss = useCallback(
    (id: string) => {
      timersRef.current.delete(id);
      dismiss.mutate(id, {
        onSuccess: () => {
          setHiddenIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          refreshQueue();
        },
        onError: (error) => {
          setHiddenIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          setJustCleared(false);
          toast.error(error.message, { testId: errorTestId(error) });
          refreshQueue();
        },
      });
    },
    [dismiss, refreshQueue],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const visibleEmails = useMemo(
    () => rows.filter((row) => !hiddenIds.has(row.id)),
    [rows, hiddenIds],
  );
  // Scheduled dates to confirm lead the pile: each one is due today or already late.
  const visibleScheduled = useMemo(
    () => scheduledRows.filter((row) => !hiddenIds.has(`scheduled-${row.occurrence_id}`)),
    [scheduledRows, hiddenIds],
  );
  const visibleRows = useMemo(
    () => [...visibleScheduled.map((row) => ({ id: `scheduled-${row.occurrence_id}` })), ...visibleEmails],
    [visibleScheduled, visibleEmails],
  );
  const { drafts: waiting, notices, statements } = useMemo(() => partitionReviewRows(visibleEmails), [visibleEmails]);
  const drafts = useMemo(() => withAnswered(withoutPairedOutgoing(waiting), answered), [waiting, answered]);

  const undoDismiss = useCallback((id: string) => {
    const pendingTimer = timersRef.current.get(id);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      timersRef.current.delete(id);
    }
    setJustCleared(false);
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const scheduleDismiss = useCallback(
    (id: string, kind: 'draft' | 'notice' | 'statement') => {
      if (timersRef.current.has(id)) return;
      if (visibleRows.length <= 1) {
        setJustCleared(true);
      }
      setHiddenIds((prev) => new Set(prev).add(id));

      const timer = setTimeout(() => {
        commitDismiss(id);
      }, DISMISS_UNDO_MS);
      timersRef.current.set(id, timer);

      toast(
        kind === 'draft'
          ? t('toasts.draftRemoved')
          : kind === 'statement'
            ? t('toasts.statementRemoved')
            : t('toasts.noticeRemoved'),
        {
          testId: `inbox-removed-${kind}`,
          duration: DISMISS_UNDO_MS,
          action: {
            label: t('toasts.undo'),
            onClick: () => undoDismiss(id),
          },
        },
      );
    },
    [commitDismiss, undoDismiss, visibleRows.length, t],
  );

  const handleClose = useCallback(() => {
    setAnswered(null);
    clearFocus();
    setJustCleared(false);
    // Opening the Buzón again shows its list, not the last email.
    closeEmail();
    closeInbox();
  }, [clearFocus, closeInbox, closeEmail]);

  const openMovementFromRow = useCallback(
    (row: ReviewRow) => {
      const prefill =
        row.event && typeof row.event === 'object'
          ? prefillFromEvent(row.event as ReviewEvent, accounts, aliases, appRate)
          : null;
      handleClose();
      openModal('transaction', {
        reviewEmailId: row.id,
        initialData: prefill ? (prefill as unknown as TransactionFormData) : null,
      });
    },
    [accounts, aliases, appRate, handleClose, openModal],
  );

  /** A statement by email opens in Importar (single-layer rule: the Buzón closes first). */
  const openStatement = useCallback(
    (row: ReviewRow) => {
      handleClose();
      router.push(`/accounts/import?email=${row.id}`);
    },
    [handleClose, router],
  );
  const bankOf = (bankId: string | null | undefined) => {
    const found = (institutions as Array<{ bank_code?: string | null; name: string; brand_color_primary?: string | null }>).find(
      (i) => i.bank_code && i.bank_code === bankId,
    );
    return found ? { name: found.name, color: found.brand_color_primary ?? null } : null;
  };

  const openOtherIncomeFromTransfer = useCallback(
    (row: ReviewRow, confirmation: OwnTransferConfirmation) => {
      const prefill = otherIncomePrefill(row, confirmation);
      handleClose();
      openModal('transaction', {
        reviewEmailId: row.id,
        initialData: prefill as unknown as TransactionFormData,
      });
    },
    [handleClose, openModal],
  );

  const scheduledCount = visibleScheduled.length;
  const deckTotal = scheduledCount + drafts.length;
  const focusAt = focusId ? drafts.findIndex((row) => row.id === focusId) : -1;
  const deckPosition =
    focusAt >= 0 ? scheduledCount + focusAt : Math.min(deckIndex, Math.max(0, deckTotal - 1));
  const activeScheduled = deckPosition < scheduledCount ? visibleScheduled[deckPosition] : null;
  const safeDeckIndex = Math.max(0, deckPosition - scheduledCount);
  const activeDraft = activeScheduled ? null : (drafts[safeDeckIndex] ?? null);
  // A form opened from the deck keeps the deck's place: after a save the next receipt takes it.
  const fromDeck = (open: () => void) => {
    setDeckIndex(deckPosition);
    open();
  };
  // Back from a form whose receipt was saved: it has left the queue. If it was the last one,
  // «todo al día» greets the person the same way as when the last receipt is cleared here.
  const savedOnReturn = focusId !== null && rowsReady && !rows.some((row) => row.id === focusId);
  const activeDraftItem = activeDraft ? reviewItemView(activeDraft) : null;
  const ownTransfer = activeDraft ? ownTransferConfirmation(activeDraft, accounts) : null;
  const ownAccount =
    activeDraft && !ownTransfer ? ownAccountConfirmation(activeDraft, accounts, aliases) : null;
  const unknownDestination =
    activeDraft && !ownTransfer && !ownAccount
      ? transferDestinationConfirmation(activeDraft, accounts, aliases)
      : null;
  const isAnswered = answered !== null && answered.rows[0].id === activeDraft?.id;
  // Both emails of one transfer, waiting: the sending one is looked up first, it may be recorded.
  const outgoing =
    ownTransfer?.sourceKind !== 'outgoing_email'
      ? null
      : ((isAnswered ? answered.rows[1] : rows.find((row) => row.id === ownTransfer.outgoingEmailId)) ?? null);
  const asked = ownTransfer ? outgoing : activeDraft;
  const searchId = !isOpen || isAnswered || !asked || another[asked.id] ? null : asked.id;
  const search = useInboxMatches(searchId, asked ? (accountFor[asked.id] ?? null) : null);
  const matches = isAnswered ? answered.matches : searchId ? (search.data ?? []) : [];
  const isSearching = searchId !== null && search.isLoading && search.fetchStatus === 'fetching';
  const questionUp = isSearching || matches.length > 0 || outgoing !== null;
  const hasExplicitChoiceCard = questionUp || Boolean(ownTransfer || ownAccount || unknownDestination);
  const offer = activeDraft && !hasExplicitChoiceCard ? missingAccountOffer(activeDraft, accounts, aliases) : null;
  const cardLink = offer?.kind === 'create' && offer.last4 ? cardLinkChoice(offer, accounts, aliases) : null;
  const markClearedIfEmpty = useCallback(
    (resolvedCount = 1) => {
      if (visibleRows.length <= resolvedCount) {
        setJustCleared(true);
      }
    },
    [visibleRows.length],
  );
  const handleOffer = (emailId: string, chosen: MissingAccountOffer) => {
    if (chosen.kind === 'create') {
      // Close the Buzón before opening the account form (single-layer rule).
      handleClose();
      openModal('account', {
        accountPrefill: { institutionId: chosen.institutionId, last4: chosen.last4, currency: chosen.currency },
        retryEmailId: emailId,
      });
      return;
    }
    setOfferBusyId(emailId);
    void (async () => {
      try {
        if (chosen.kind === 'reactivate') await reactivateAccount.mutateAsync(chosen.accountId);
        await retryEmail.mutateAsync(emailId);
        toast.success(
          chosen.kind === 'reactivate'
            ? t('missingAccount.reactivated', { name: chosen.accountName })
            : t('missingAccount.recording'),
          { testId: `inbox-offer-done-${chosen.kind}` },
        );
        markClearedIfEmpty(1);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      } finally {
        setOfferBusyId(null);
      }
    })();
  };
  /** The email's digits become that account's debit card; then the email is read again and recorded there. */
  const handleLinkCard = (emailId: string, chosen: MissingAccountOffer, accountId: string) => {
    if (chosen.kind !== 'create' || !chosen.last4) return;
    const last4 = chosen.last4;
    const name = accounts.find((a) => a.id === accountId)?.name ?? '';
    setOfferBusyId(emailId);
    void (async () => {
      try {
        await saveCard.mutateAsync({ accountId, last4, network: null, expiry: null });
        await retryEmail.mutateAsync(emailId);
        toast.success(t('missingAccount.linked', { last4, name }), { testId: 'inbox-offer-done-link' });
        markClearedIfEmpty(1);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error), { testId: errorTestId(error) });
      } finally {
        setOfferBusyId(null);
      }
    })();
  };
  /** A new account whose debit card is the email's: its own number is left for the person to write. */
  const handleCreateWithCard = (emailId: string, chosen: MissingAccountOffer) => {
    if (chosen.kind !== 'create') return;
    handleClose();
    openModal('account', {
      accountPrefill: { institutionId: chosen.institutionId, last4: chosen.last4, currency: chosen.currency, asCard: true },
      retryEmailId: emailId,
    });
  };
  const stepDeck = (delta: number) => {
    // The answered one leaves now: what came after it takes its place.
    const moved = isAnswered && delta > 0 ? 0 : delta;
    setAnswered(null);
    clearFocus();
    setDeckIndex(Math.max(0, Math.min(deckTotal - 1, deckPosition + moved)));
  };

  const hideKey = (key: string, hidden: boolean) =>
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (hidden) next.add(key);
      else next.delete(key);
      return next;
    });

  /** Confirm (swipe right) or skip (swipe left) a scheduled date; both offer «Deshacer». */
  const resolveScheduled = (row: UpcomingRow, how: 'confirm' | 'skip') => {
    const key = `scheduled-${row.occurrence_id}`;
    const name = ruleText.name({ description: row.description ?? '', category_id: row.category_id, type: row.type });
    if (visibleRows.length <= 1) setJustCleared(true);
    hideKey(key, true);
    const failed = (error: Error) => {
      hideKey(key, false);
      setJustCleared(false);
      toast.error(t('scheduled.notSaved'), { description: error.message });
    };
    if (how === 'confirm') {
      confirmScheduled.mutate(
        { occurrenceId: row.occurrence_id!, amount: null },
        {
          onSuccess: () =>
            toast.success(t('scheduled.confirmed', { name }), {
              testId: 'inbox-scheduled-confirmed',
              action: {
                label: t('scheduled.undo'),
                onClick: () => {
                  setJustCleared(false);
                  undoScheduled.mutate(
                    { occurrenceId: row.occurrence_id! },
                    { onSuccess: () => hideKey(key, false), onError: failed },
                  );
                },
              },
            }),
          onError: failed,
        },
      );
    } else {
      skipScheduled.mutate(
        { id: row.schedule_id, date: row.due_date, skipped: true },
        {
          onSuccess: () =>
            toast(t('scheduled.skipped', { name }), {
              testId: 'inbox-scheduled-skipped',
              action: {
                label: t('scheduled.undo'),
                onClick: () => {
                  setJustCleared(false);
                  skipScheduled.mutate(
                    { id: row.schedule_id, date: row.due_date, skipped: false },
                    { onSuccess: () => hideKey(key, false), onError: failed },
                  );
                },
              },
            }),
          onError: failed,
        },
      );
    }
  };

  return (
    <ViewEmailProvider value={viewEmail}>
    <Sheet
      open={isOpen}
      onClose={handleClose}
      side="right"
      title={t('title')}
      headerAside={
        questionUp && !viewEmail.emailId ? <InboxStepper index={deckPosition} total={deckTotal} onStep={stepDeck} /> : null
      }
      // B1: an empty Buzón says it once, in its own empty state, not again in the header.
      description={!questionUp && visibleRows.length > 0 ? t('descPending') : undefined}
      bodyClassName="flex flex-col gap-6 overflow-x-hidden bg-canvas px-5 py-5"
    >
      {viewEmail.emailId ? <InboundEmailView emailId={viewEmail.emailId} /> : null}
      {/* The list stays mounted (its deck position and swipes survive) and comes back as it was. */}
      <div className={viewEmail.emailId ? 'hidden' : 'contents'}>
      {visibleRows.length === 0 && !answered ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center" data-testid="inbox-clear">
          <YMark
            size={56}
            tone="action"
            animation={justCleared || savedOnReturn ? 'logro' : 'none'}
          />
          <AchievementBadge label={t('clearBadge')} />
          <p data-testid="inbox-clear-body" className="small text-ink-2 max-w-xs">
            {t('clearBody')}
          </p>
          <Button variant="secondary" size="sm" onClick={handleClose}>
            {t('done')}
          </Button>
        </div>
      ) : (
        <>
          {activeScheduled ? (
            <ScheduledReceiptCard
              key={activeScheduled.occurrence_id}
              row={activeScheduled}
              index={deckPosition}
              total={deckTotal}
              today={today}
              reduceMotion={reduceMotion}
              busy={confirmScheduled.isPending || skipScheduled.isPending}
              onStep={stepDeck}
              onConfirm={() => resolveScheduled(activeScheduled, 'confirm')}
              onSkip={() => resolveScheduled(activeScheduled, 'skip')}
            />
          ) : isSearching ? (
            <div data-testid="inbox-searching" className="mx-auto flex w-full max-w-[330px] flex-col gap-4 md:max-w-[380px]">
              <Skeleton variant="card" label={t('already.searching')} />
              <Skeleton variant="panel" />
            </div>
          ) : asked && matches.length > 0 ? (
            <AlreadyRecordedCard
              key={asked.id}
              row={asked}
              matches={matches}
              accounts={accounts}
              accountId={accountFor[asked.id] ?? null}
              sourceName={
                accounts.find(
                  (a) =>
                    a.id ===
                    (accountFor[asked.id] ??
                      prefillFromEvent(asked.event as ReviewEvent, accounts, aliases, appRate).account_id),
                )?.name ?? null
              }
              onAnswered={() => setAnswered({ rows: [asked], matches, at: safeDeckIndex })}
              onUndone={() => setAnswered(null)}
              onAnother={() => markAnother(asked.id)}
              onSearchAgain={() => void search.refetch()}
            />
          ) : activeDraft && ownTransfer && outgoing ? (
            <TransferPairCard
              key={activeDraft.id}
              rows={[activeDraft, outgoing]}
              confirmation={ownTransfer}
              accounts={accounts}
              onAnswered={() => setAnswered({ rows: [activeDraft, outgoing], matches: [], at: safeDeckIndex })}
              onUndone={() => setAnswered(null)}
              onTwo={() => {
                markAnother(outgoing.id);
                fromDeck(() => openOtherIncomeFromTransfer(activeDraft, ownTransfer));
              }}
              onSearchAgain={() => void search.refetch()}
            />
          ) : activeDraft && ownTransfer ? (
            <OwnTransferCard
              key={activeDraft.id}
              emailId={activeDraft.id}
              confirmation={ownTransfer}
              index={scheduledCount + safeDeckIndex}
              total={deckTotal}
              onStep={stepDeck}
              onOtherIncome={() => fromDeck(() => openOtherIncomeFromTransfer(activeDraft, ownTransfer))}
              onResolved={markClearedIfEmpty}
            />
          ) : activeDraft && ownAccount ? (
            <OwnAccountCard
              key={activeDraft.id}
              emailId={activeDraft.id}
              confirmation={ownAccount}
              accounts={accounts}
              index={scheduledCount + safeDeckIndex}
              total={deckTotal}
              onStep={stepDeck}
              onResolved={() => markClearedIfEmpty(1)}
            />
          ) : activeDraft && unknownDestination ? (
            <TransferDestinationCard
              key={activeDraft.id}
              emailId={activeDraft.id}
              confirmation={unknownDestination}
              accounts={accounts}
              index={scheduledCount + safeDeckIndex}
              total={deckTotal}
              onStep={stepDeck}
              onResolved={() => markClearedIfEmpty(1)}
            />
          ) : activeDraft && activeDraftItem ? (
            <ReceiptCard
              key={activeDraft.id}
              row={activeDraft}
              item={activeDraftItem}
              index={scheduledCount + safeDeckIndex}
              total={deckTotal}
              reduceMotion={reduceMotion}
              onStep={stepDeck}
              onReview={() => fromDeck(() => openMovementFromRow(activeDraft))}
              onDismiss={() => scheduleDismiss(activeDraft.id, 'draft')}
              offer={offer}
              offerBusy={offerBusyId === activeDraft.id}
              onOffer={offer ? () => handleOffer(activeDraft.id, offer) : undefined}
              cardLink={cardLink}
              onLinkCard={offer ? (accountId) => handleLinkCard(activeDraft.id, offer, accountId) : undefined}
              onCreateWithCard={offer ? () => handleCreateWithCard(activeDraft.id, offer) : undefined}
            />
          ) : null}

          {statements.length > 0 ? (
            <div className="-mx-5 flex flex-col" data-testid="inbox-statements">
              <h3 className="label text-ink-2 px-5 mb-2">{t('statement.groupTitle')}</h3>
              {statements.map((row) => (
                <StatementNoteRow
                  key={row.id}
                  row={row}
                  bank={bankOf(row.bank_id)}
                  reduceMotion={reduceMotion}
                  onReview={() => openStatement(row)}
                  onDismiss={() => scheduleDismiss(row.id, 'statement')}
                />
              ))}
            </div>
          ) : null}

          {notices.length > 0 ? (
            <div className="-mx-5 flex flex-col">
              <h3 className="label text-ink-2 px-5 mb-2">{t('noticesTitle')}</h3>
              {notices.map((row) => (
                <PlainNoteRow
                  key={row.id}
                  row={row}
                  item={reviewItemView(row)}
                  allowManual={canAnnotateNotice(row)}
                  reduceMotion={reduceMotion}
                  onManual={() => openMovementFromRow(row)}
                  onDismiss={() => scheduleDismiss(row.id, 'notice')}
                />
              ))}
            </div>
          ) : null}

          {/* Transfer-choice cards do not swipe (they move money): no swipe hint when nothing else is shown. */}
          {!hasExplicitChoiceCard || notices.length > 0 || statements.length > 0 ? (
            <p className="mt-auto pt-2 text-center label text-ink-2">
              {t('hint')}
            </p>
          ) : null}
        </>
      )}
      </div>
    </Sheet>
    </ViewEmailProvider>
  );
}
