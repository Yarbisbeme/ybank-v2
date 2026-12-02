'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Button, toast } from '@/components/atoms';
import { Field, TextInput } from '@/components/molecules';
import { useAddAccountDigits, useDigitAliases, useRemoveAccountDigits } from '@/hooks/useIngestion';

/**
 * Other card digits that identify this account in bank emails (doc 06 §5.4): a new debit card,
 * an additional card. The DB validates them and re-processes the emails that now match.
 */
export function CardDigitsField({ accountId }: { accountId: string }) {
  const t = useTranslations('accountForm.digits');
  const { data: aliases = [] } = useDigitAliases();
  const add = useAddAccountDigits();
  const remove = useRemoveAccountDigits();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const mine = aliases.filter((a) => a.account_id === accountId);

  const submit = () => {
    setError(null);
    add.mutate(
      { accountId, last4: text },
      {
        onSuccess: (pending) => {
          setText('');
          toast.success(
            // Pending emails are not recorded by themselves: they stay in the inbox, suggesting this account.
            pending > 0
              ? t('addedPending', { count: pending })
              : t('added'),
          );
        },
        onError: (e) => setError(e.message),
      },
    );
  };

  return (
    // Spans the editor's two-column grid: an input and its button side by side need the room.
    <div className="col-span-full flex flex-col gap-2">
      <Field
        label={t('label')}
        htmlFor="acc-extra-digits"
        hint={t('hint')}
        error={error ?? undefined}
      >
        <div className="flex gap-2 max-w-sm">
          <TextInput
            id="acc-extra-digits"
            inputMode="numeric"
            maxLength={4}
            placeholder="1234"
            value={text}
            invalid={Boolean(error)}
            onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (text.length === 4) submit();
              }
            }}
          />
          <Button
            type="button"
            variant="secondary"
            className="shrink-0"
            disabled={text.length !== 4}
            loading={add.isPending}
            onClick={submit}
          >
            {t('add')}
          </Button>
        </div>
      </Field>

      {mine.length > 0 ? (
        <ul aria-label={t('list')} className="flex flex-wrap gap-2">
          {mine.map((alias) => (
            <li
              key={alias.last4}
              className="inline-flex items-center gap-1.5 rounded-chip border border-line bg-surface-sunk pl-2.5 pr-1 h-8"
            >
              <span className="card-number text-ink">•••• {alias.last4}</span>
              <span className="nav text-ink-2">{alias.source === 'learned' ? t('sources.learned') : alias.source === 'manual' ? t('sources.manual') : ''}</span>
              <button
                type="button"
                aria-label={t('remove', { last4: alias.last4 })}
                onClick={() => remove.mutate({ accountId, last4: alias.last4 })}
                className="inline-flex h-6 w-6 items-center justify-center rounded-chip text-ink-2 hover:bg-surface hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-action"
              >
                <X size={14} strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
