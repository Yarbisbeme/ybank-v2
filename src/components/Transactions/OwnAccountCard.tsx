'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button, Money, toast, type CurrencyCode } from '@/components/atoms';
import { Field, SearchSelect } from '@/components/molecules';
import { useConfirmInboundEmail } from '@/hooks/useIngestion';
import { ownAccountPayload, type OwnAccountConfirmation } from '@/lib/review-queue';
import type { Account } from '@/types';
import { errorTestId } from '@/i18n/use-error-text';
import { useInboxStore } from '@/store/useInboxStore';
import { TransferReceiptFrame } from './TransferReceiptFrame';

export interface OwnAccountCardProps {
  emailId: string;
  confirmation: OwnAccountConfirmation;
  accounts: Account[];
  index: number;
  total: number;
  onStep: (delta: number) => void;
  onResolved?: () => void;
}

/**
 * "¿Es tu cuenta?" (doc 06 §5.6): a bank receipt of a transfer to a nickname that looks like one
 * of the person's own accounts. No swipe: it moves money, so it waits for an explicit choice.
 */
export function OwnAccountCard({
  emailId,
  confirmation,
  accounts,
  index,
  total,
  onStep,
  onResolved,
}: OwnAccountCardProps) {
  const t = useTranslations('inbox');
  const confirm = useConfirmInboundEmail();
  const askAgain = useInboxStore((s) => s.askAgain);
  const [sourceId, setSourceId] = useState(confirmation.sourceAccountId);
  const [destinationId, setDestinationId] = useState(confirmation.destinationAccountId);
  const [choice, setChoice] = useState<'own' | 'other' | null>(null);

  const sameCurrency = accounts.filter((a) => a.is_active !== false && a.currency === confirmation.currency);
  const option = (a: Account) => ({ id: a.id, label: a.name, subLabel: a.institution?.name ?? a.currency });
  const sourceOptions = sameCurrency.filter((a) => a.type !== 'credit_card').map(option);
  const destinationOptions = sameCurrency.filter((a) => a.id !== sourceId).map(option);
  const askSource = confirmation.sourceAccountId === '';

  const record = (destination: string | null) => {
    setChoice(destination ? 'own' : 'other');
    confirm.mutate(
      { emailId, payload: ownAccountPayload({ ...confirmation, sourceAccountId: sourceId }, destination) },
      {
        onSuccess: () => {
          onResolved?.();
          toast.success(destination ? t('own.savedOwn') : t('own.savedOther'), {
            testId: destination ? 'own-account-saved-own' : 'own-account-saved-other',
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
      ariaLabel={t('own.label')}
      badgeLabel={t('own.label')}
      date={confirmation.date}
      index={index}
      total={total}
      onStep={onStep}
    >
      <div className="flex flex-col gap-1">
        <Money value={confirmation.amount} currency={confirmation.currency as CurrencyCode} size="l" tone="default" />
        <h3 className="title-s text-ink">{confirmation.nickname}</h3>
      </div>

      <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
        <div className="flex flex-col gap-1">
          <p
            className="body-strong text-ink"
            data-testid="own-account-question"
            data-mode={confirmation.bankName ? 'suggested' : 'none'}
            data-bank={confirmation.bankName ?? undefined}
          >
            {confirmation.bankName ? t('own.question', { bank: confirmation.bankName }) : t('own.questionNoBank')}
          </p>
          <p className="small text-ink-2">{t('own.body', { nickname: confirmation.nickname })}</p>
        </div>

        {askSource ? (
          <Field label={t('own.from')} htmlFor={`own-source-${emailId}`}>
            <SearchSelect
              id={`own-source-${emailId}`}
              options={sourceOptions}
              value={sourceId}
              onChange={setSourceId}
              placeholder={t('own.chooseAccount')}
            />
          </Field>
        ) : null}

        <Field label={t('own.to')} htmlFor={`own-destination-${emailId}`}>
          <SearchSelect
            id={`own-destination-${emailId}`}
            options={destinationOptions}
            value={destinationId}
            onChange={setDestinationId}
            placeholder={t('own.chooseAccount')}
          />
        </Field>

        <div className="flex items-center justify-between gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={!sourceId || !destinationId || confirm.isPending}
            loading={choice === 'own'}
            onClick={() => record(destinationId)}
          >
            {t('own.yes')}
          </Button>
          <button
            type="button"
            disabled={!sourceId || confirm.isPending}
            onClick={() => record(null)}
            className="rounded-chip px-2 py-1 small font-medium text-ink-2 hover:bg-surface-sunk hover:text-ink transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('own.no')}
          </button>
        </div>
      </div>
    </TransferReceiptFrame>
  );
}
