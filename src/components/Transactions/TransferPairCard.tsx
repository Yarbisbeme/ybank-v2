'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronRight, Mail, WifiOff } from 'lucide-react';
import { Button, toast, type CurrencyCode } from '@/components/atoms';
import { useIsOnline } from '@/hooks/useIsOnline';
import { useConfirmOwnTransfer, useUnlinkInboundEmail } from '@/hooks/useIngestion';
import { errorTestId } from '@/i18n/use-error-text';
import type { OwnTransferConfirmation, ReviewRow } from '@/lib/review-queue';
import { cn } from '@/lib/utils';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import type { Account } from '@/types';
import { AnsweredLine, QUIET_ANSWER } from './AlreadyRecordedCard';
import { useViewEmail } from './InboundEmailView';
import { RECEIPT_COLUMN, RECEIPT_LINE, ReceiptCard, ReceiptFigure, ReceiptLine, ReceiptPaper } from './ReceiptPaper';

export interface TransferPairCardProps {
  /** The arrival first (it asks for both), then the email of what left. */
  rows: [ReviewRow, ReviewRow];
  confirmation: OwnTransferConfirmation;
  accounts: Account[];
  onAnswered: () => void;
  onUndone: () => void;
  onTwo: () => void;
  onSearchAgain: () => void;
}

/**
 * What left and what arrived, both waiting: one question for the two emails (doc 06 §5.10 B7).
 * Loose paper between the two cards until it is recorded; then it meets both.
 */
export function TransferPairCard({ rows, confirmation, accounts, onAnswered, onUndone, onTwo, onSearchAgain }: TransferPairCardProps) {
  const t = useTranslations('inbox.pair');
  const locale = useLocale() as Locale;
  const online = useIsOnline();
  const email = useViewEmail();
  const confirm = useConfirmOwnTransfer();
  const unlink = useUnlinkInboundEmail();
  const [done, setDone] = useState(false);
  const [arrival, outgoing] = rows;
  const busy = confirm.isPending;

  const record = () =>
    confirm.mutate(arrival.id, {
      onSuccess: () => {
        onAnswered();
        setDone(true);
      },
      onError: (error) => {
        // Written by hand meanwhile: the Buzón asks about that movement instead.
        if ((error as { code?: string }).code === 'db.already_recorded') onSearchAgain();
        toast.error(error.message, { testId: errorTestId(error) });
      },
    });
  const undo = () =>
    unlink.mutate(
      { emailId: arrival.id, rows },
      {
        onSuccess: () => {
          setDone(false);
          onUndone();
        },
        onError: (error) => toast.error(error.message, { testId: errorTestId(error) }),
      },
    );

  const side = (id: string, text: string, date: string) => (
    <button
      type="button"
      data-testid="pair-email"
      data-email-id={id}
      onClick={() => email?.open(id)}
      className={cn(RECEIPT_LINE, 'min-h-11 cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-action')}
    >
      <span className="min-w-0 flex-1 break-words">{text}</span>
      <span className="shrink-0 whitespace-nowrap text-ink-2">{shortDate(date, locale)}</span>
      <ChevronRight size={14} strokeWidth={2} aria-hidden="true" className="shrink-0 text-ink-2" />
    </button>
  );

  const heading = (
    <div className="flex flex-col gap-1.5">
      <ReceiptFigure amount={confirmation.amount} currency={confirmation.currency as CurrencyCode} sign="none" income={false} />
      <h3 data-testid="pair-title" className="title-s text-ink break-words">
        {done ? t('transferTo', { account: confirmation.destinationAccountName }) : t('question')}
      </h3>
    </div>
  );

  return (
    <div data-testid="transfer-pair" data-review-id={arrival.id} data-state={done ? 'done' : 'ask'} className={RECEIPT_COLUMN}>
      <div data-testid="pair-source" data-account-id={confirmation.sourceAccountId} className="relative z-20">
        <ReceiptCard
          account={accounts.find((a) => a.id === confirmation.sourceAccountId)}
          name={confirmation.sourceAccountName}
        />
      </div>

      {done ? (
        <ReceiptPaper under over>
          <p className="label text-ink-2">{shortDate(confirmation.sentDate, locale, { withYear: true })}</p>
          {heading}
          <div className="flex flex-col border-t border-dashed border-line-strong pt-1.5">
            <ReceiptLine icon={<Mail strokeWidth={2} />}>{t('twoEmails')}</ReceiptLine>
          </div>
          <AnsweredLine busy={unlink.isPending} onUndo={undo}>{t('recordedOnce')}</AnsweredLine>
        </ReceiptPaper>
      ) : (
        <article
          aria-label={t('label')}
          className="relative z-10 -mx-2.5 my-3.5 flex flex-col gap-3 rounded-panel border border-line-strong bg-surface-raised p-4 shadow-card-flat md:mx-0"
        >
          <p className="label text-ink-2">{t('label')}</p>
          {heading}
          <div className="flex flex-col border-t border-dashed border-line-strong pt-1.5">
            {side(outgoing.id, t('left', { account: confirmation.sourceAccountName }), confirmation.sentDate)}
            {side(arrival.id, t('arrived', { account: confirmation.destinationAccountName }), confirmation.date)}
            {online ? null : <ReceiptLine data-testid="already-offline" icon={<WifiOff strokeWidth={2} />}>{t('offline')}</ReceiptLine>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button size="sm" data-testid="pair-yes" disabled={!online} loading={busy} onClick={record}>{t('yes')}</Button>
            <button type="button" data-testid="pair-no" disabled={!online || busy} onClick={onTwo} className={QUIET_ANSWER}>
              {t('no')}
            </button>
          </div>
        </article>
      )}

      {/* On a phone it peeks from the bottom edge, as in a transfer's receipt. */}
      <div
        data-testid="pair-destination"
        data-account-id={confirmation.destinationAccountId}
        className="relative z-20 -mx-5 h-[132px] overflow-hidden px-5 md:mx-0 md:h-auto md:overflow-visible md:px-0"
      >
        <ReceiptCard
          account={accounts.find((a) => a.id === confirmation.destinationAccountId)}
          name={confirmation.destinationAccountName}
        />
      </div>
    </div>
  );
}
