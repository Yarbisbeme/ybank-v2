'use client'

import { useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { useTheme } from '@teispace/next-themes'
import { AlertTriangle, Check } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { Account } from '@/types'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import type { StatementApplyResult, StatementCurrency } from '@/features/statements/core/types'
import { buildStatementConfirmView } from '@/features/statements/core/confirm-view'
import { cn } from '@/lib/utils'
import { useModalStore } from '@/store/useModalStore'
import { AchievementBadge, Button, Money, YMark, formatMoney } from '@/components/atoms'
import {
  YCard,
  getAccountCardStyle,
  getCardWashAlpha,
  hexToWash,
  mapDbPatternToCardShape,
} from '@/components/organisms'

const emptySubscribe = () => () => {}

export interface StatementConfirmStepProps {
  account: Account
  currency: StatementCurrency
  result: StatementApplyResult
  periodStart?: string | null
  periodEnd?: string | null
  closingBalance?: string | number | null
  matchedCount?: number
  coveredCount?: number
  /** The account was created from this statement (phase D): no "Ya en YBank", and «Hazla tuya». */
  created?: boolean
  onImportAnother: () => void
}

/**
 * Componente 3 — Honest closing confirmation paired with the user's updated YCard.
 * Celebrates in .ink-band + --lime ONLY when balanceAfter reconciles with the statement's
 * closing balance; shows calm credit or pending surfaces otherwise.
 */
export function StatementConfirmStep({
  account,
  currency,
  result,
  periodStart = null,
  periodEnd = null,
  closingBalance = null,
  matchedCount = 0,
  coveredCount = 0,
  created = false,
  onImportAnother,
}: StatementConfirmStepProps) {
  const router = useRouter()
  const openModal = useModalStore((s) => s.openModal)
  const t = useTranslations('statements.confirm')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE
  const { resolvedTheme } = useTheme()
  const isHydrated = useSyncExternalStore(emptySubscribe, () => true, () => false)
  const isDark = isHydrated && resolvedTheme === 'dark'

  const view = buildStatementConfirmView({
    accountType: account.type,
    balanceAfter: result.balanceAfter,
    closingBalance,
    matchedCount,
    coveredCount,
  })

  // With today's adjustment the account holds something else than the period's closing balance:
  // what it holds now is the figure that leads.
  const adjusted = result.balanceNow != null && result.balanceNow !== result.balanceAfter
  const shownBalance = adjusted ? (result.balanceNow as number) : result.balanceAfter

  const periodLabel =
    periodStart && periodEnd
      ? `${shortDate(periodStart, locale)} – ${shortDate(periodEnd, locale)}`
      : null

  const activeColor = account.color || account.institution?.brand_color_primary || ''
  const cardStyle = getAccountCardStyle(account)
  const isReconciled = view.outcome === 'reconciled'
  const isDifference = view.outcome === 'difference'

  const summaryBlock = (
    <div
      className={cn(
        'grid grid-cols-2 gap-4 pt-4 border-t',
        isReconciled ? 'ink-band-border' : 'border-line',
      )}
    >
      {periodLabel ? (
        <div className="min-w-0">
          <p className={cn('label', isReconciled ? 'ink-band-muted' : 'text-ink-2')}>
            {t('periodLabel')}
          </p>
          <p className="body-strong mt-0.5 truncate">{periodLabel}</p>
        </div>
      ) : null}

      {/* A new account had nothing in YBank: "0 movimientos" would be noise. */}
      {created ? null : (
        <div className="min-w-0" data-testid="statement-confirm-already">
          <p className={cn('label', isReconciled ? 'ink-band-muted' : 'text-ink-2')}>
            {t('alreadyInYbankLabel')}
          </p>
          <p className="body-strong tabular-nums mt-0.5">
            {t('alreadyInYbankCount', { count: view.alreadyInYbankCount })}
          </p>
        </div>
      )}
    </div>
  )

  return (
    <div
      data-testid="statement-confirm"
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-start"
    >
      <section
        data-testid="statement-confirm-panel"
        data-outcome={view.outcome}
        aria-label={t('panelAria')}
        className={cn(
          'lg:col-span-7 rounded-panel border p-5 sm:p-7 flex flex-col gap-5',
          isReconciled
            ? 'ink-band dark:bg-surface-raised border-lime/40'
            : isDifference
              ? 'bg-surface border-pending/40'
              : 'bg-surface border-line',
        )}
      >
        {isReconciled ? (
          <div className="flex items-center gap-2.5 flex-wrap">
            <span
              aria-hidden="true"
              data-testid="statement-confirm-ymark"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-tile bg-surface border border-line"
            >
              <YMark tone="action" animation="logro" size={22} />
            </span>
            <span data-testid="statement-confirm-badge" className="inline-flex">
              <AchievementBadge label={t('badgeReconciled')} />
            </span>
          </div>
        ) : isDifference ? (
          <div className="flex items-center gap-2 text-pending label">
            <AlertTriangle size={16} strokeWidth={2} className="shrink-0" aria-hidden="true" />
            <span>{t('badgeSavedWithGap')}</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-credit label">
            <Check size={16} strokeWidth={2.2} className="shrink-0" aria-hidden="true" />
            <span>{t('badgeSaved')}</span>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <p className={cn('small', isReconciled ? 'ink-band-muted' : 'text-ink-2')}>
            {adjusted
              ? view.isCreditCard
                ? t('debtCurrentLabel')
                : t('balanceCurrentLabel')
              : isReconciled
                ? view.isCreditCard
                  ? t('debtClosingLabel')
                  : t('balanceClosingLabel')
                : view.isCreditCard
                  ? t('debtCurrentLabel')
                  : t('balanceCurrentLabel')}
          </p>

          <div data-testid="statement-confirm-balance">
            <Money
              value={shownBalance}
              currency={currency}
              size="l"
              className={isReconciled ? 'text-inherit' : undefined}
            />
          </div>

          <h1
            data-testid="statement-confirm-title"
            data-count={result.addedCount}
            data-created={created}
            className={cn(
              'title-s mt-1.5',
              isReconciled ? 'text-inherit' : 'text-ink',
            )}
          >
            {created
              ? t('createdTitle', { count: result.addedCount, account: account.name })
              : t('title', { count: result.addedCount, account: account.name })}
          </h1>

          {view.outcome === 'no_closing' ? (
            <p className="small text-ink-2 mt-0.5">{t('noClosingNote')}</p>
          ) : null}

          {view.outcome === 'difference' &&
          view.differenceAmount !== null &&
          view.closingBalance !== null ? (
            <p
              data-testid="statement-confirm-difference"
              className="small text-pending mt-0.5 tabular-nums"
            >
              {t('differenceNote', {
                diff: formatMoney(view.differenceAmount, { currency }),
                closing: formatMoney(view.closingBalance, { currency }),
              })}
            </p>
          ) : null}
        </div>

        {summaryBlock}

        <div className="flex flex-col sm:flex-row gap-2.5 w-full sm:w-auto pt-1">
          <Button
            variant="primary"
            data-testid="statement-confirm-go-account"
            onClick={() => router.push(`/accounts?accountId=${result.accountId}`)}
            className="w-full sm:w-auto"
          >
            {t('goToAccount')}
          </Button>
          <Button
            variant="secondary"
            data-testid="statement-confirm-import-another"
            onClick={onImportAnother}
            className={cn(
              'w-full sm:w-auto',
              isReconciled
                ? 'bg-white/12 text-[#f4f3ef] border-white/25 hover:bg-white/20 dark:bg-surface dark:text-ink dark:border-line-strong dark:hover:bg-surface-sunk'
                : '',
            )}
          >
            {t('importAnother')}
          </Button>
        </div>
      </section>

      <aside
        data-testid="statement-confirm-card-stage"
        aria-label={account.name}
        style={{
          backgroundColor: hexToWash(activeColor, getCardWashAlpha(isDark)),
        }}
        className="lg:col-span-5 rounded-panel border border-line p-5 sm:p-6 flex flex-col items-center gap-4 transition-colors duration-250"
      >
        <div className="w-full max-w-[296px]">
          <YCard
            name={account.name}
            balance={shownBalance}
            creditLimit={account.credit_limit}
            currency={account.currency}
            accountType={account.type}
            bankName={account.institution?.name}
            bankLogoUrl={account.institution?.logo_url}
            last4={account.last_4_digits}
            color={activeColor || undefined}
            {...cardStyle}
            shape={mapDbPatternToCardShape(
              account.custom_pattern || account.institution?.card_pattern,
              account.type,
            )}
            active={false}
            tilt
            inspectable
          />
        </div>
        <p className="small text-ink-2 text-center">
          {view.isCreditCard ? t('cardUpdatedDebt') : t('cardUpdatedBalance')}
        </p>
        {created ? (
          // Just born: the next thing worth doing is making it yours (colour, shape, finish).
          <button
            type="button"
            data-testid="statement-make-it-yours"
            onClick={() => openModal('account', { accountId: result.accountId })}
            className="small text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('makeItYours')}
          </button>
        ) : null}
      </aside>
    </div>
  )
}
