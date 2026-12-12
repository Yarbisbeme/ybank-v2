'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Button, Money, toast, type CurrencyCode } from '@/components/atoms';
import { useConfirmOwnTransfer } from '@/hooks/useIngestion';
import type { OwnTransferConfirmation } from '@/lib/review-queue';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { TransferReceiptFrame } from './TransferReceiptFrame';

export interface OwnTransferCardProps {
  emailId: string;
  confirmation: OwnTransferConfirmation;
  index: number;
  total: number;
  onStep: (delta: number) => void;
  onOtherIncome: () => void;
  onResolved?: (resolvedCount: number) => void;
}

/**
 * "¿Es tu transferencia?" (doc 06 §5.9 E2/E3/W1): incoming transfer matching an outgoing transfer
 * whose destination was unknown, or one already sent to this account 2-7 days earlier. Confirming
 * merges/links them via confirm_own_transfer().
 */
export function OwnTransferCard({
  emailId,
  confirmation,
  index,
  total,
  onStep,
  onOtherIncome,
  onResolved,
}: OwnTransferCardProps) {
  const t = useTranslations('inbox');
  const locale = useLocale() as Locale;
  const confirm = useConfirmOwnTransfer();
  const isWaitingOutgoing = confirmation.sourceKind === 'outgoing_email';
  const copy = ({
    outgoing_email: { hint: 'ownTransfer.hintWaiting', saved: 'ownTransfer.savedWaiting' },
    transaction: { hint: 'ownTransfer.hintExisting', saved: 'ownTransfer.savedExisting' },
    linked_transfer: { hint: 'ownTransfer.hintLinked', saved: 'ownTransfer.savedLinked' },
  } as const)[confirmation.sourceKind];
  const names = { source: confirmation.sourceAccountName, destination: confirmation.destinationAccountName };

  const handleConfirm = () => {
    confirm.mutate(emailId, {
      onSuccess: () => {
        onResolved?.(isWaitingOutgoing ? 2 : 1);
        toast.success(t(copy.saved, names), { testId: `own-transfer-saved-${confirmation.sourceKind}` });
      },
      onError: (error) => toast.error(error.message),
    });
  };

  return (
    <TransferReceiptFrame
      emailId={emailId}
      ariaLabel={t('ownTransfer.label')}
      badgeLabel={t('ownTransfer.label')}
      date={confirmation.date}
      index={index}
      total={total}
      onStep={onStep}
    >
      <div className="flex flex-col gap-1">
        <Money value={confirmation.amount} currency={confirmation.currency as CurrencyCode} size="l" tone="default" />
        <p className="title-s text-ink flex items-center gap-2 min-w-0">
          <span data-testid="own-transfer-source" className="truncate">{confirmation.sourceAccountName}</span>
          <ArrowRight size={16} strokeWidth={2} className="shrink-0 text-ink-2" aria-hidden="true" />
          <span data-testid="own-transfer-destination" className="truncate">{confirmation.destinationAccountName}</span>
        </p>
        <p className="small text-ink-2">
          {t('ownTransfer.sentOn', { date: shortDate(confirmation.sentDate, locale) })}
        </p>
      </div>

      <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
        <div className="flex flex-col gap-1">
          <p className="body-strong text-ink">
            {t('ownTransfer.question', { source: confirmation.sourceAccountName })}
          </p>
          <p data-testid="own-transfer-hint" data-source-kind={confirmation.sourceKind} className="small text-ink-2">
            {t(copy.hint, names)}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Button
            variant="primary"
            size="sm"
            disabled={confirm.isPending}
            loading={confirm.isPending}
            onClick={handleConfirm}
          >
            {t('ownTransfer.yes')}
          </Button>
          <button
            type="button"
            disabled={confirm.isPending}
            onClick={onOtherIncome}
            className="rounded-chip px-2 py-1 small font-medium text-ink-2 hover:bg-surface-sunk hover:text-ink transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('ownTransfer.no')}
          </button>
        </div>
      </div>
    </TransferReceiptFrame>
  );
}
