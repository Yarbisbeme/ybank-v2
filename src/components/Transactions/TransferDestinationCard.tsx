'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Button, Money, toast, type CurrencyCode } from '@/components/atoms';
import { Field, SearchSelect } from '@/components/molecules';
import { useConfirmInboundEmail } from '@/hooks/useIngestion';
import {
  resolveTransferDestinationState,
  transferDestinationPayload,
  type TransferDestinationConfirmation,
} from '@/lib/review-queue';
import type { Account } from '@/types';
import { errorTestId } from '@/i18n/use-error-text';
import { useInboxStore } from '@/store/useInboxStore';
import { TransferReceiptFrame } from './TransferReceiptFrame';

export interface TransferDestinationCardProps {
  emailId: string;
  confirmation: TransferDestinationConfirmation;
  accounts: Account[];
  index: number;
  total: number;
  onStep: (delta: number) => void;
  onResolved?: () => void;
}

/**
 * "¿A dónde fue?" (doc 06 §5.9 E1/E5): outgoing transfer whose email named no destination.
 * Lets the user assign one of their own accounts (no DGII tax) or confirm third party in one tap.
 */
export function TransferDestinationCard({
  emailId,
  confirmation,
  accounts,
  index,
  total,
  onStep,
  onResolved,
}: TransferDestinationCardProps) {
  const t = useTranslations('inbox');
  const confirm = useConfirmInboundEmail();
  const askAgain = useInboxStore((s) => s.askAgain);
  const [sourceId, setSourceId] = useState(confirmation.sourceAccountId);
  // The DB's suggestion (#136) comes already chosen; recording still takes the person's tap.
  const [destinationId, setDestinationId] = useState(confirmation.suggestedAccountId);
  const [choice, setChoice] = useState<'own' | 'other' | null>(null);

  const sameCurrency = accounts.filter((a) => a.is_active !== false && a.currency === confirmation.currency);
  const option = (a: Account) => ({ id: a.id, label: a.name, subLabel: a.institution?.name ?? a.currency });
  const sourceOptions = sameCurrency.filter((a) => a.type !== 'credit_card').map(option);
  const destinationOptions = sameCurrency.filter((a) => a.id !== sourceId).map(option);
  const askSource = confirmation.sourceAccountId === '';
  const selectedSourceName =
    accounts.find((a) => a.id === sourceId)?.name || confirmation.sourceAccountName;
  const destState = resolveTransferDestinationState(confirmation, destinationId, accounts);

  const record = (destination: string | null) => {
    setChoice(destination ? 'own' : 'other');
    confirm.mutate(
      {
        emailId,
        payload: transferDestinationPayload({ ...confirmation, sourceAccountId: sourceId }, destination),
      },
      {
        onSuccess: () => {
          onResolved?.();
          toast.success(destination ? t('destination.savedOwn') : t('destination.savedOther'), {
            testId: destination ? 'destination-saved-own' : 'destination-saved-other',
          });
        },
        onError: (error) => {
          // Written by hand meanwhile: the Buzón asks whether it is that one.
          if ((error as { code?: string }).code === 'db.already_recorded') askAgain(emailId, sourceId || null);
          toast.error(error.message, { testId: errorTestId(error) });
        },
        onSettled: () => setChoice(null),
      },
    );
  };

  return (
    <TransferReceiptFrame
      emailId={emailId}
      ariaLabel={t('destination.label')}
      badgeLabel={t('destination.label')}
      date={confirmation.date}
      index={index}
      total={total}
      onStep={onStep}
    >
      <div className="flex flex-col gap-1">
        <Money value={confirmation.amount} currency={confirmation.currency as CurrencyCode} size="l" tone="default" />
        {selectedSourceName ? (
          <p className="title-s text-ink flex items-center gap-2 min-w-0">
            <span className="truncate">{selectedSourceName}</span>
            <ArrowRight size={16} strokeWidth={2} className="shrink-0 text-ink-2" aria-hidden="true" />
            {/* The account being asked about, still a question (ink-2) until the person confirms. */}
            <span data-testid="destination-heading" className="truncate text-ink-2">
              {destState.headingTarget}
            </span>
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
        <div className="flex flex-col gap-1">
          <p
            data-testid="destination-question"
            data-mode={destState.mode}
            data-account={destState.chosenName || undefined}
            className="body-strong text-ink"
          >
            {destState.mode === 'suggested' && destState.chosenName
              ? t('destination.questionSuggested', { account: destState.chosenName })
              : destState.mode === 'chosen' && destState.chosenName
                ? t('destination.questionChosen', { account: destState.chosenName })
                : selectedSourceName
                  ? t('destination.question', { source: selectedSourceName })
                  : t('destination.questionNoSource')}
          </p>
          <p className="small text-ink-2">
            {destState.mode === 'suggested' && selectedSourceName
              ? t('destination.hintSuggested', { source: selectedSourceName })
              : destState.mode === 'chosen' && destState.chosenName
                ? selectedSourceName
                  ? t('destination.hintChosen', { source: selectedSourceName, account: destState.chosenName })
                  : t('destination.hintChosenNoSource', { account: destState.chosenName })
                : t('destination.hint')}
          </p>
        </div>

        {askSource ? (
          <Field label={t('own.from')} htmlFor={`dest-source-${emailId}`}>
            <SearchSelect
              id={`dest-source-${emailId}`}
              options={sourceOptions}
              value={sourceId}
              onChange={setSourceId}
              placeholder={t('own.chooseAccount')}
            />
          </Field>
        ) : null}

        <Field label={t('destination.to')} htmlFor={`dest-target-${emailId}`}>
          <SearchSelect
            id={`dest-target-${emailId}`}
            options={destinationOptions}
            value={destinationId}
            onChange={setDestinationId}
            placeholder={t('destination.chooseAccount')}
          />
        </Field>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Button
            variant="primary"
            size="sm"
            disabled={!sourceId || !destinationId || confirm.isPending}
            loading={choice === 'own'}
            onClick={() => record(destinationId)}
          >
            {t('destination.yesOwn')}
          </Button>
          <button
            type="button"
            data-testid="destination-other"
            disabled={!sourceId || confirm.isPending}
            onClick={() => record(null)}
            className="rounded-chip px-2 py-1 small font-medium text-ink-2 hover:bg-surface-sunk hover:text-ink transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('destination.noOther')}
          </button>
        </div>
      </div>
    </TransferReceiptFrame>
  );
}
