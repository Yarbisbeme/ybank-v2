'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Money, toast, type CurrencyCode } from '@/components/atoms';
import { Field, SearchSelect } from '@/components/molecules';
import { useConfirmInboundEmail } from '@/hooks/useIngestion';
import { ownAccountPayload, type OwnAccountConfirmation } from '@/lib/review-queue';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import type { Account } from '@/types';

export interface OwnAccountCardProps {
  emailId: string;
  confirmation: OwnAccountConfirmation;
  accounts: Account[];
  index: number;
  total: number;
  onStep: (delta: number) => void;
}

const stepButton =
  'inline-flex h-6 w-6 items-center justify-center rounded-chip text-ink-2 hover:bg-surface-sunk hover:text-ink disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2';

/**
 * "¿Es tu cuenta?" (doc 06 §5.6): a bank receipt of a transfer to a nickname that looks like one
 * of the person's own accounts. Same archetype as the other receipts (the amount leads, the
 * dashed rule), but no swipe: it moves money, so it waits for an explicit choice. The DB records
 * it (confirm_inbound_email) and, when it is the person's, learns the nickname.
 */
export function OwnAccountCard({ emailId, confirmation, accounts, index, total, onStep }: OwnAccountCardProps) {
  const t = useTranslations('inbox');
  const locale = useLocale() as Locale;
  const confirm = useConfirmInboundEmail();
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
        // The refreshed inbox drops the email; what was chosen stays on screen if it fails.
        onSuccess: () => toast.success(destination ? t('own.savedOwn') : t('own.savedOther')),
        onError: (error) => toast.error(error.message),
        onSettled: () => setChoice(null),
      },
    );
  };

  return (
    <div className="relative pb-2">
      {total > 1 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2.5 bottom-0 h-5 rounded-panel border border-line bg-surface opacity-75 scale-[0.97] origin-bottom"
        />
      ) : null}

      <article
        data-review-id={emailId}
        aria-label={t('own.label')}
        className="relative flex flex-col gap-3.5 rounded-panel border border-line-strong bg-surface p-4 sm:p-5 shadow-card"
      >
        <div className="flex items-center justify-between gap-2 label text-ink-2">
          <span>{shortDate(confirmation.date, locale)}</span>
          {total > 1 ? (
            <div className="inline-flex items-center gap-1 tabular-nums">
              <button type="button" disabled={index === 0} onClick={() => onStep(-1)} aria-label={t('receipt.previous')} className={stepButton}>
                <ChevronLeft size={14} strokeWidth={2} />
              </button>
              <span>{t('receipt.position', { current: index + 1, total })}</span>
              <button type="button" disabled={index === total - 1} onClick={() => onStep(1)} aria-label={t('receipt.next')} className={stepButton}>
                <ChevronRight size={14} strokeWidth={2} />
              </button>
            </div>
          ) : (
            <span>{t('own.label')}</span>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <Money value={confirmation.amount} currency={confirmation.currency as CurrencyCode} size="l" tone="muted" />
          <h3 className="title-s text-ink">{confirmation.nickname}</h3>
        </div>

        <div className="flex flex-col gap-3 border-t border-dashed border-line-strong pt-3">
          <div className="flex flex-col gap-1">
            <p className="body-strong text-ink">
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
      </article>
    </div>
  );
}
