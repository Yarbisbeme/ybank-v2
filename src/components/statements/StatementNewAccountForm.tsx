'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button, formatMoney, type CurrencyCode } from '@/components/atoms'
import { AmountInput, Field, Segmented, TextInput } from '@/components/molecules'
import { shortDate } from '@/shared/i18n/format'
import { DEFAULT_LOCALE, isLocale } from '@/shared/i18n/locales'
import type { NewAccountInput, NewAccountType } from '@/features/statements/core/new-account-view'
import type { StatementNewAccountProposal } from '@/features/statements/core/types'

const LINK =
  'self-start small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2'

export interface StatementNewAccountFormProps {
  proposal: StatementNewAccountProposal
  /** The statement's closing balance (a card: its debt): the balance the account will have. */
  closing: number | null
  periodStart: string
  periodEnd: string
  linesCount: number
  name: string
  type: NewAccountType
  onChangeName: (name: string) => void
  onChangeType: (type: NewAccountType) => void
  creating: boolean
  error: string | null
  onCreate: (input: NewAccountInput) => void
}

/**
 * Phase D, component 2 (owner 2026-12-09, maqueta estados-fase-d/comp2): «Crear esta cuenta». The
 * figure that leads is the balance it will have, from the statement; the person decides only the
 * name and type (the card takes them as they are typed) and, if it changed, today's balance.
 */
export function StatementNewAccountForm({
  proposal,
  closing,
  periodStart,
  periodEnd,
  linesCount,
  name,
  type,
  onChangeName,
  onChangeType,
  creating,
  error,
  onCreate,
}: StatementNewAccountFormProps) {
  const t = useTranslations('statements.door')
  const rawLocale = useLocale()
  const locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE
  const currency = proposal.currency as CurrencyCode
  const isCard = type === 'credit_card'
  // What the bank shows at the generation date, when the PDF prints it. It is the balance the
  // account will really have; the period's closing balance only explains the history.
  const bankToday = proposal.currentBalance != null ? Number(proposal.currentBalance) : null
  const bankTodayDate = proposal.currentBalanceDate ?? null
  const [creditLimit, setCreditLimit] = useState('')
  const [currentBalance, setCurrentBalance] = useState(() =>
    bankToday != null ? String(bankToday) : '',
  )
  const [showToday, setShowToday] = useState(bankToday != null)
  const errorRef = useRef<HTMLParagraphElement>(null)

  // The refusal is said next to the button and brought into view (on a phone it sat under the nav).
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'center' })
  }, [error])

  const opening = proposal.openingBalance !== null ? formatMoney(Number(proposal.openingBalance), { currency }) : null

  return (
    <div className="flex flex-col items-center w-full">
      <p className="small text-ink-2" data-testid="statement-new-what">
        {t('unbornBody', { type, bank: proposal.bankName ?? '', currency: proposal.currency, last4: proposal.last4 ?? '····' })}
      </p>

      {closing !== null || bankToday !== null ? (
        <div className="mt-3 flex flex-col items-center gap-0.5" data-testid="statement-new-figure">
          {bankToday !== null ? (
            <>
              <span className="label text-ink-2" data-testid="statement-new-bank-today-label" data-date={bankTodayDate ?? undefined}>
                {isCard
                  ? t('newTodayDebtAt', { date: bankTodayDate ? shortDate(bankTodayDate, locale) : '' })
                  : t('newTodayAt', { date: bankTodayDate ? shortDate(bankTodayDate, locale) : '' })}
              </span>
              <span className="money-l text-ink tabular-nums" data-testid="statement-new-bank-today">
                {formatMoney(bankToday, { currency })}
              </span>
              {closing !== null ? (
                <span className="small text-ink-2" data-testid="statement-new-period-closing" data-date={periodEnd}>
                  {t('newPeriodAt', {
                    date: shortDate(periodEnd, locale),
                    amount: formatMoney(closing, { currency }),
                  })}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="label text-ink-2">
                {isCard ? t('newDebtAt', { date: shortDate(periodEnd, locale) }) : t('newBalanceAt', { date: shortDate(periodEnd, locale) })}
              </span>
              <span className="money-l text-ink tabular-nums">{formatMoney(closing ?? 0, { currency })}</span>
            </>
          )}
          {opening ? (
            <span
              className="small text-ink-2"
              data-testid="statement-new-history"
              data-start={periodStart}
              data-count={linesCount}
            >
              {proposal.openingComputed
                ? t('newHistoryComputed', { date: shortDate(periodStart, locale), amount: opening, bank: proposal.bankName ?? '', count: linesCount })
                : t('newHistory', { date: shortDate(periodStart, locale), amount: opening, count: linesCount })}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="mt-7 w-full max-w-sm flex flex-col gap-4 text-left" data-testid="statement-new-form">
        <Field label={t('name')} htmlFor="new-account-name">
          <TextInput id="new-account-name" value={name} onChange={(e) => onChangeName(e.target.value)} disabled={creating} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="label text-ink-2">{t('type')}</span>
          <Segmented<NewAccountType>
            aria-label={t('typeLabel')}
            data-testid="statement-new-type"
            fullWidth
            value={type}
            onChange={onChangeType}
            options={[
              { value: 'savings', label: t('typeSavings') },
              { value: 'checking', label: t('typeChecking') },
              { value: 'credit_card', label: t('typeCard') },
            ]}
          />
        </div>
        {isCard && !proposal.creditLimit ? (
          <Field label={t('limit')} htmlFor="new-account-limit" hint={t('limitHint')}>
            <AmountInput id="new-account-limit" currency={currency} value={creditLimit} onChange={setCreditLimit} />
          </Field>
        ) : null}
        {showToday ? (
          <Field
            label={isCard ? t('todayDebt') : t('todayBalance')}
            htmlFor="new-account-today"
            hint={bankToday !== null ? t('todayPrefilledHint') : t('todayHint')}
          >
            <AmountInput id="new-account-today" currency={currency} value={currentBalance} onChange={setCurrentBalance} />
          </Field>
        ) : (
          <button type="button" data-testid="statement-new-today-toggle" onClick={() => setShowToday(true)} className={LINK}>
            {isCard ? t('todayToggleDebt') : t('todayToggle')}
          </button>
        )}
        <Button
          data-testid="statement-create-account"
          fullWidth
          loading={creating}
          loadingLabel={t('creating')}
          onClick={() => onCreate({ name, type, creditLimit, currentBalance })}
        >
          {t('create')}
        </Button>
        {error ? (
          <p ref={errorRef} role="alert" data-testid="statement-create-error" className="small text-debit">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  )
}
