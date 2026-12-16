'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CircleAlert, Mail, WifiOff } from 'lucide-react';
import { Button, formatMoney, toast, type CurrencyCode } from '@/components/atoms';
import { useCategories } from '@/hooks/useCatalogs';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useLinkInboundEmail, useUnlinkInboundEmail } from '@/hooks/useIngestion';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { errorTestId } from '@/i18n/use-error-text';
import { entersCard, matchAccountId, noticeTitle, type InboxMatch } from '@/lib/inbox-matches';
import { reviewItemView, type ReviewRow } from '@/lib/review-queue';
import { cn, getCategoryIcon } from '@/lib/utils';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import type { Account } from '@/types';
import { ViewEmailButton } from './InboundEmailView';
import { RECEIPT_COLUMN, ReceiptCard, ReceiptFigure, ReceiptLine, ReceiptPaper } from './ReceiptPaper';

export const QUIET_ANSWER =
  'min-h-11 rounded-chip px-2 small font-medium text-ink-2 hover:text-ink cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-action';

/** What an answer did, with its way back: it takes the place of the question, so nothing jumps. */
export function AnsweredLine({ children, busy, onUndo }: { children: ReactNode; busy: boolean; onUndo: () => void }) {
  const t = useTranslations('inbox.toasts');
  const online = useIsOnline();
  const undo = useRef<HTMLButtonElement>(null);
  // The button that was pressed is gone: the focus goes to the one thing left to do.
  useEffect(() => undo.current?.focus({ preventScroll: true }), []);
  return (
    <div role="status" data-testid="inbox-answered" className="flex items-center justify-between gap-3">
      <p className="small text-ink">{children}</p>
      <button
        ref={undo}
        type="button"
        data-testid="inbox-answer-undo"
        disabled={busy || !online}
        onClick={onUndo}
        className={cn(QUIET_ANSWER, 'shrink-0 text-ink underline underline-offset-4 decoration-line-strong')}
      >
        {t('undo')}
      </button>
    </div>
  );
}

export interface AlreadyRecordedCardProps {
  row: ReviewRow;
  matches: InboxMatch[];
  accounts: Account[];
  /** The account the person chose, when the email names none we know. */
  accountId: string | null;
  /** The account the money left, to say what changes when the arrival was recorded alone. */
  sourceName: string | null;
  onAnswered: () => void;
  onUndone: () => void;
  onAnother: () => void;
  onSearchAgain: () => void;
}

/**
 * «Ya tienes este movimiento. ¿Es el mismo?» (doc 06 §5.10). Paper that meets the card is already
 * recorded; the bank's notice is loose below until the person says it is the same, and then it
 * slides under that receipt. Opening, stepping, errors and «No, es otro» do not move anything.
 */
export function AlreadyRecordedCard({
  row,
  matches,
  accounts,
  accountId,
  sourceName,
  onAnswered,
  onUndone,
  onAnother,
  onSearchAgain,
}: AlreadyRecordedCardProps) {
  const t = useTranslations('inbox.already');
  const tr = useTranslations('movementForm.receipt');
  const locale = useLocale() as Locale;
  const online = useIsOnline();
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const { data: categories = [] } = useCategories();
  const link = useLinkInboundEmail();
  const unlink = useUnlinkInboundEmail();
  const [state, setState] = useState<'ask' | 'joining' | 'done' | 'changed'>('ask');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [height, setHeight] = useState<number>();
  const root = useRef<HTMLDivElement>(null);

  const several = matches.length > 1;
  const chosen = several ? matches.find((m) => m.transaction_id === pickedId) : matches[0];
  const shown = chosen ?? matches[0];
  const listing = several && state !== 'done';
  const enters = entersCard(row, shown);
  const cardId = matchAccountId(row, shown);
  const item = reviewItemView(row);
  const currency = shown.currency as CurrencyCode;
  const amount = formatMoney(item.amount ?? shown.amount, { currency: item.currency as CurrencyCode });
  const title = noticeTitle(row);
  const arrival = shown.how === 'arrival';
  const isIncome = shown.type === 'income';
  const ownTransfer = !isIncome && shown.transfer_to_account_id !== null;
  const nameOf = (id: string | null) => accounts.find((a) => a.id === id)?.name;
  const titleOf = (match: InboxMatch) => {
    const destination = match.type === 'income' ? undefined : nameOf(match.transfer_to_account_id);
    return destination ? t('transferTo', { account: destination }) : match.description || tr('noDescription');
  };
  const category = categories.find((c) => c.id === shown.category_id);

  const startOver = () => {
    setState('ask');
    setPickedId(null);
    setHeight(undefined);
  };
  const join = () => {
    if (!chosen) return;
    link.mutate(
      { emailId: row.id, transactionId: chosen.transaction_id, accountId },
      {
        onSuccess: () => {
          // The sheet keeps its height, so the card stays where it is when the notice goes.
          setHeight(root.current?.offsetHeight);
          onAnswered();
          setState(reduceMotion ? 'done' : 'joining');
        },
        onError: (error) => {
          if ((error as { code?: string }).code === 'db.link_changed') setState('changed');
          else toast.error(error.message, { testId: errorTestId(error) });
        },
      },
    );
  };
  const undo = () =>
    unlink.mutate(
      { emailId: row.id, rows: [row] },
      {
        onSuccess: () => {
          startOver();
          onUndone();
        },
        onError: (error) => toast.error(error.message, { testId: errorTestId(error) }),
      },
    );

  const card = (
    <div data-testid="already-card" data-account-id={cardId} className="relative z-20">
      <ReceiptCard account={accounts.find((a) => a.id === cardId)} name={nameOf(cardId) ?? tr('unknownAccount')} />
    </div>
  );
  const paper = (
    <ReceiptPaper under={!enters} over={enters}>
      {listing ? (
        <fieldset className="min-w-0">
          <legend className="label text-ink-2">{t('each', { amount: formatMoney(shown.amount, { currency }) })}</legend>
          <div className="mt-1 divide-y divide-line">
            {matches.map((match) => (
              <label key={match.transaction_id} className="flex min-h-[52px] cursor-pointer items-center gap-3 py-1.5">
                <input
                  type="radio"
                  name={`same-${row.id}`}
                  data-testid="already-option"
                  data-transaction-id={match.transaction_id}
                  checked={pickedId === match.transaction_id}
                  disabled={state === 'joining'}
                  onChange={() => setPickedId(match.transaction_id)}
                  className="size-5 shrink-0 cursor-pointer accent-action"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="body-strong truncate text-ink">{titleOf(match)}</span>
                  <span className="small text-ink-2">
                    {match.origin === 'manual'
                      ? t('byHand', { date: shortDate(match.date, locale) })
                      : shortDate(match.date, locale)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <>
          <p className="label text-ink-2">{shortDate(shown.date, locale, { withYear: true })}</p>
          <div className="flex flex-col gap-1.5">
            <ReceiptFigure
              amount={shown.amount}
              currency={currency}
              sign={isIncome ? 'positive' : ownTransfer ? 'none' : 'negative'}
              income={isIncome}
            />
            <h3 data-testid="already-title" className="title-s text-ink break-words">{titleOf(shown)}</h3>
          </div>
          {category || state === 'done' ? (
            <div className="flex flex-col border-t border-dashed border-line-strong pt-1.5">
              {category ? <ReceiptLine icon={getCategoryIcon(category.icon)}>{category.name}</ReceiptLine> : null}
              {state === 'done' ? (
                <div className={reduceMotion ? undefined : 'y2-row-enter'}>
                  <ReceiptLine data-testid="already-by-email" icon={<Mail strokeWidth={2} />}>{t('alsoByEmail')}</ReceiptLine>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </ReceiptPaper>
  );

  return (
    <div
      ref={root}
      data-testid="already-recorded"
      data-review-id={row.id}
      data-state={state}
      data-how={shown.how}
      data-count={matches.length}
      className="isolate"
      style={{ minHeight: height }}
    >
      <div className={cn(RECEIPT_COLUMN, 'relative z-10')}>
        {enters ? null : card}
        {paper}
        {enters ? card : null}
      </div>

      <div className="relative z-0 mx-auto mt-[18px] w-full max-w-[350px] md:max-w-[380px]">
        {state === 'done' ? (
          <AnsweredLine busy={unlink.isPending} onUndo={undo}>
            {!arrival ? t('joined') : sourceName ? t('joinedArrival', { account: sourceName, amount }) : t('joinedArrivalNoName')}
          </AnsweredLine>
        ) : (
          <article
            data-testid="already-notice"
            aria-label={t('label')}
            onAnimationEnd={() => state === 'joining' && setState('done')}
            className={cn(
              'flex flex-col gap-3 rounded-panel border border-line-strong bg-surface-raised p-4 shadow-card-flat',
              state === 'joining' && 'y2-notice-join',
            )}
          >
            <div className="flex items-baseline justify-between gap-2 label text-ink-2">
              <span>{t('from', { date: shortDate(item.date, locale) })}</span>
              <ViewEmailButton emailId={row.id} />
            </div>
            <h3 className="title-s text-ink break-words">{t(`notice.${title.key}`, { amount, merchant: title.merchant })}</h3>

            <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
              {state === 'changed' ? (
                <>
                  <ReceiptLine role="alert" data-testid="already-changed" icon={<CircleAlert strokeWidth={2} />}>{t('changed')}</ReceiptLine>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="self-start"
                    data-testid="already-again"
                    onClick={() => {
                      startOver();
                      onSearchAgain();
                    }}
                  >
                    {t('again')}
                  </Button>
                </>
              ) : (
                <>
                  <p data-testid="already-question" className="body-strong text-ink">
                    {several
                      ? t('questionSeveral', { count: matches.length })
                      : arrival
                        ? t('questionArrival', { account: nameOf(shown.account_id) ?? tr('unknownAccount') })
                        : t('question')}
                  </p>
                  {online ? null : <ReceiptLine data-testid="already-offline" icon={<WifiOff strokeWidth={2} />}>{t('offline')}</ReceiptLine>}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      size="sm"
                      data-testid="already-yes"
                      disabled={!online || !chosen || state === 'joining'}
                      loading={link.isPending}
                      onClick={join}
                    >
                      {several ? t('yesChosen') : arrival ? t('yesArrival') : t('yes')}
                    </Button>
                    <button
                      type="button"
                      data-testid="already-no"
                      disabled={!online || link.isPending || state === 'joining'}
                      onClick={onAnother}
                      className={QUIET_ANSWER}
                    >
                      {several ? t('noneOfThem') : t('no')}
                    </button>
                  </div>
                </>
              )}
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
