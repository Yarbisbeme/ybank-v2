'use client'

import { useMemo, useState } from 'react'
import { AlertCircle, AlertTriangle, Check, ChevronDown } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { Account, CategoryTree } from '@/types'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import {
  buildStatementReviewView,
  canSelectCardPayment,
  canSelectThirdParty,
  classifyStatementWarnings,
  type StatementLineDecision,
} from '@/features/statements/core/review-view'
import type {
  StatementCurrency,
  StatementPreview,
  StatementPreviewLine,
} from '@/features/statements/core/types'
import { cn } from '@/lib/utils'
import { Button, ChangedValue, Money, formatMoney } from '@/components/atoms'
import { SearchSelect, TextInput, type SearchSelectOption } from '@/components/molecules'
import { resolveCardHex } from '@/components/organisms'

export interface StatementReviewStepProps {
  fileName: string
  periodStart: string
  periodEnd: string
  currency: StatementCurrency
  accounts: Account[]
  activeAccountId: string
  preview: StatementPreview
  warnings?: readonly string[]
  autoMapped: boolean
  categories: CategoryTree[]
  selectedIndices: ReadonlySet<number>
  lineDecisions: Readonly<Record<number, StatementLineDecision | undefined>>
  categoryOverrides: Readonly<Record<number, string | null>>
  descriptionOverrides: Readonly<Record<number, string>>
  onToggleIndex: (index: number) => void
  onToggleBatch: (indices: readonly number[], selected: boolean) => void
  onChangeLineDecision: (index: number, decision: StatementLineDecision | null) => void
  onChangeCategory: (index: number, categoryId: string | null) => void
  onChangeDescription: (index: number, description: string) => void
  onAdjustColumns: () => void
  /**
   * What the bank shows at the statement's generation date, when the PDF prints it. It is not the
   * period's closing balance: the account may hold something else today.
   */
  bankCurrentBalance?: string | null
  bankCurrentBalanceDate?: string | null
  /** The person chose to set the account's balance to what the bank shows today. */
  adjustToBankBalance: boolean
  onChangeAdjustToBankBalance: (next: boolean) => void
  /** Absent for a statement by email: the person did not choose the file (phase F). */
  onChangeFile?: () => void
  /**
   * A statement by email with nothing to add: «Listo» records the cut with no lines, and its
   * notice leaves the Buzón (phase F), in place of choosing another file.
   */
  doneAction?: { label: string; onClick: () => void; loading: boolean }
  onApply: () => void
  isApplying: boolean
  applyError: string | null
}

function accountSwatchHex(account: Account): string {
  return resolveCardHex(account.color || account.institution?.brand_color_primary || undefined)
}

function sortOwnAccounts(
  accounts: readonly Account[],
  suggestedOwnAccountId?: string | null,
): Account[] {
  if (!suggestedOwnAccountId) return [...accounts]
  return [...accounts].sort((a, b) => {
    if (a.id === suggestedOwnAccountId) return -1
    if (b.id === suggestedOwnAccountId) return 1
    return 0
  })
}

/**
 * Componente 1 — Cotejo / Libreta viva: flat statement comparison ledger directly on --canvas,
 * live balance projection, own/card/third-party transfers (#235/#237), and covered lines (#228).
 */
export function StatementReviewStep({
  fileName,
  periodStart,
  periodEnd,
  currency,
  accounts,
  activeAccountId,
  preview,
  warnings,
  autoMapped,
  categories,
  selectedIndices,
  lineDecisions,
  categoryOverrides,
  descriptionOverrides,
  onToggleIndex,
  onToggleBatch,
  onChangeLineDecision,
  onChangeCategory,
  onChangeDescription,
  onAdjustColumns,
  bankCurrentBalance = null,
  bankCurrentBalanceDate = null,
  adjustToBankBalance,
  onChangeAdjustToBankBalance,
  onChangeFile,
  doneAction,
  onApply,
  isApplying,
  applyError,
}: StatementReviewStepProps) {
  const t = useTranslations('statements.review')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE

  const [expandedRowIndex, setExpandedRowIndex] = useState<number | null>(null)
  const [hasUserInteracted, setHasUserInteracted] = useState(false)
  const [sectionOverride, setSectionOverride] = useState<{
    covered?: boolean
    extra?: boolean
    matched?: boolean
  }>({})

  const view = useMemo(
    () => buildStatementReviewView(preview, selectedIndices, lineDecisions),
    [preview, selectedIndices, lineDecisions],
  )
  const warningSummary = useMemo(() => classifyStatementWarnings(warnings), [warnings])
  const hasReadingWarning =
    warningSummary.hasTotalsMismatch || warningSummary.unreadableLineCount > 0

  const ownTransferAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          acc.id !== activeAccountId &&
          acc.currency === currency &&
          acc.type !== 'credit_card' &&
          acc.is_active !== false,
      ),
    [accounts, activeAccountId, currency],
  )

  const creditCardAccounts = useMemo(
    () =>
      accounts.filter(
        (acc) =>
          acc.id !== activeAccountId &&
          acc.currency === currency &&
          acc.type === 'credit_card' &&
          acc.is_active !== false,
      ),
    [accounts, activeAccountId, currency],
  )

  const accountNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const acc of accounts) {
      map.set(acc.id, acc.name)
    }
    return map
  }, [accounts])

  const { categoryOptions, categoryLabels } = useMemo(() => {
    const opts: SearchSelectOption[] = [{ id: '', label: t('noCategory') }]
    const labels = new Map<string, string>()

    for (const parent of categories) {
      opts.push({ id: parent.id, label: parent.name })
      labels.set(parent.id, parent.name)
      for (const child of parent.subcategories ?? []) {
        opts.push({ id: child.id, label: child.name, subLabel: parent.name })
        labels.set(child.id, child.name)
      }
    }

    return { categoryOptions: opts, categoryLabels: labels }
  }, [categories, t])

  const periodLabel = `${shortDate(periodStart, locale)} – ${shortDate(periodEnd, locale, { withYear: true })}`
  const allRegularSelected =
    view.regularMissingLines.length > 0 &&
    view.regularMissingLines.every((line) => selectedIndices.has(line.index))

  const showCovered = sectionOverride.covered ?? view.headlineKind === 'all_covered'
  const showExtra = sectionOverride.extra ?? false
  const showMatched = sectionOverride.matched ?? false

  let readingWarningText = ''
  if (warningSummary.hasTotalsMismatch && warningSummary.unreadableLineCount > 0) {
    readingWarningText = t('warningTotalsAndUnreadable', {
      count: warningSummary.unreadableLineCount,
    })
  } else if (warningSummary.hasTotalsMismatch) {
    readingWarningText = t('warningTotalsMismatch')
  } else if (warningSummary.unreadableLineCount > 0) {
    readingWarningText = t('warningUnreadableLines', {
      count: warningSummary.unreadableLineCount,
    })
  }

  let headlineText = ''
  let subtitleText = ''
  let headlineClass = 'text-ink'

  if (view.headlineKind === 'all_covered') {
    headlineText = t('headlineAllCovered')
    subtitleText = preview.coveredUntil
      ? t('subtitleAllCovered', {
          count: view.coveredLines.length,
          date: shortDate(preview.coveredUntil, locale),
        })
      : t('subtitleAllCoveredNoDate')
  } else if (view.headlineKind === 'reconciles') {
    headlineText = t('headlineReconciles')
    headlineClass = 'text-credit'
    subtitleText = t('subtitleReconciles', {
      balance: formatMoney(preview.balance?.closingBalance ?? 0, { currency }),
    })
  } else if (view.headlineKind === 'missing_no_balance') {
    headlineText = t('headlineMissing', {
      count: view.transferLines.length + view.regularMissingLines.length,
    })
    subtitleText = t('subtitleNoBalance')
  } else if (view.headlineKind === 'up_to_date_no_balance') {
    headlineText = t('headlineUpToDateNoBalance')
    headlineClass = 'text-credit'
    subtitleText = t('subtitleNoBalance')
  } else if (view.headlineKind === 'missing_with_balance' && view.projection) {
    headlineText = t('headlineMissing', {
      count: view.transferLines.length + view.regularMissingLines.length,
    })
    subtitleText = view.projection.isReconciled
      ? t('subtitleDifferenceReconciles', {
          count: view.selectedCount,
          balance: formatMoney(view.projection.closingBalance, { currency }),
        })
      : t('subtitleDifferenceRemains', {
          projected: formatMoney(view.projection.absGap, { currency }),
        })
  } else if (view.projection) {
    headlineText = t('headlineMismatchNoMissing')
    subtitleText = t('subtitleDifferenceRemains', {
      projected: formatMoney(view.projection.absGap, { currency }),
    })
  }

  const handleToggleRow = (index: number) => {
    setHasUserInteracted(true)
    onToggleIndex(index)
  }

  const handleDecisionChange = (index: number, next: StatementLineDecision | null) => {
    setHasUserInteracted(true)
    onChangeLineDecision(index, next)
  }

  const renderTransferStatusNote = (line: StatementPreviewLine) => {
    const decision = lineDecisions[line.index]
    const hasJoin = (line.joinCandidates?.length ?? 0) > 0
    const isDebit = line.direction === 'debit'

    if (decision?.mode === 'join' && decision.joinTransactionId) {
      const candidate = line.joinCandidates?.find(
        (c) => c.transactionId === decision.joinTransactionId,
      )
      if (candidate) {
        return (
          <span data-testid="transfer-status" data-mode="join" data-account={candidate.accountName} className="font-semibold text-credit">
            {isDebit
              ? t('transferToAccount', { account: candidate.accountName })
              : t('transferFromAccount', { account: candidate.accountName })}
          </span>
        )
      }
    }

    if (decision?.mode === 'own' && decision.ownAccountId) {
      const accName = accountNameById.get(decision.ownAccountId)
      if (accName) {
        return (
          <span data-testid="transfer-status" data-mode="own" data-account={accName} className="font-semibold text-credit">
            {isDebit
              ? t('transferToAccount', { account: accName })
              : t('transferFromAccount', { account: accName })}
          </span>
        )
      }
    }

    if (decision?.mode === 'card' && decision.cardAccountId) {
      const cardName = accountNameById.get(decision.cardAccountId)
      if (cardName) {
        return (
          <span data-testid="transfer-status" data-mode="card" data-account={cardName} className="font-semibold text-credit">
            {t('cardPaymentTo', { account: cardName })}
          </span>
        )
      }
    }

    if (decision?.mode === 'third_party') {
      return (
        <span data-testid="transfer-status" data-mode="third_party" className="text-ink-2">
          {canSelectThirdParty(line) ? t('transferToOther') : t('taxNotSeparableNote')}
        </span>
      )
    }

    if (decision?.mode === 'expense') {
      return (
        <span data-testid="transfer-status" data-mode="expense" className="text-ink-2">
          {isDebit ? t('savedAsExpense') : t('savedAsIncome')}
        </span>
      )
    }

    if (!hasJoin) {
      return (
        <span data-testid="transfer-status" data-mode="ask" className="font-semibold text-pending">
          {isDebit ? t('askWhereOut') : t('askWhereIn')}
        </span>
      )
    }

    return null
  }

  const actionableTotal = view.transferLines.length + view.regularMissingLines.length
  const showNotices = autoMapped || preview.alreadyImported || hasReadingWarning || warningSummary.hasNoOpeningBalance
  const bankToday = bankCurrentBalance != null ? Number(bankCurrentBalance) : 0
  const isCreditCardAccount = accounts.find((a) => a.id === activeAccountId)?.type === 'credit_card'

  return (
    <div
      data-testid="statement-review-step"
      className="flex flex-col gap-5 pb-24 md:pb-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span data-testid="review-file-name" className="label">
          {fileName}
        </span>
        {actionableTotal > 0 && onChangeFile ? (
          <button
            type="button"
            onClick={onChangeFile}
            className="py-1 small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {t('changeFile')}
          </button>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <h2
          data-testid="review-headline"
          data-kind={view.headlineKind}
          data-missing={actionableTotal}
          className={cn('title-l md:money-l', headlineClass)}
        >
          {headlineText}
        </h2>
        <p className="small text-ink-2 max-w-[60ch]">{subtitleText}</p>
      </div>

      {view.projection && view.headlineKind !== 'all_covered' ? (
        <div
          data-testid="reconcile-balance-strip"
          className="border-y border-line py-3.5 flex flex-col gap-2.5"
        >
          <div className="grid grid-cols-2 sm:grid-cols-[auto_auto_1fr] items-end gap-3 sm:gap-7">
            <div className="min-w-0 flex flex-col gap-0.5">
              <span className="label">{t('statementClosing')}</span>
              <span className="title font-bold text-ink tabular-nums">
                {formatMoney(view.projection.closingBalance, { currency })}
              </span>
            </div>

            <div className="min-w-0 flex flex-col gap-0.5">
              <span className="label">
                {actionableTotal === 0 ? t('currentYbankLabel') : t('ybankClosing')}
              </span>
              <span
                data-testid="projected-balance-value"
                className={cn(
                  'title font-bold tabular-nums',
                  view.projection.isReconciled ? 'text-credit' : 'text-ink',
                )}
              >
                <ChangedValue value={view.projection.projectedBalance}>
                  {formatMoney(view.projection.projectedBalance, { currency })}
                </ChangedValue>
              </span>
            </div>

            <div className="col-span-2 sm:col-span-1 sm:justify-self-end sm:self-center">
              <span
                data-testid="reconcile-gap-label"
                data-reconciled={view.projection.isReconciled}
                data-gap={view.projection.absGap}
                className={cn(
                  'small font-semibold tabular-nums',
                  view.projection.isReconciled ? 'text-credit' : 'text-pending',
                )}
              >
                {view.projection.isReconciled
                  ? t('reconcilesExact')
                  : t('gapLabel', {
                      amount: formatMoney(view.projection.absGap, { currency }),
                    })}
              </span>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="h-1 w-full overflow-hidden rounded-chip bg-track"
          >
            <div
              style={{ width: `${view.projection.progressPct}%` }}
              className={cn(
                'h-full rounded-chip',
                view.projection.isReconciled ? 'bg-credit' : 'bg-ink',
                hasUserInteracted &&
                  'transition-[width,background-color] duration-250 ease-(--ease-standard)',
              )}
            />
          </div>
        </div>
      ) : null}

      {bankCurrentBalance !== null ? (
        <div
          data-testid="statement-bank-current"
          className="border-y border-line py-3 flex flex-col gap-2"
        >
          <p
            data-testid="statement-bank-current-note"
            data-kind={isCreditCardAccount ? 'debt' : 'balance'}
            data-amount={bankCurrentBalance ?? undefined}
            data-date={bankCurrentBalanceDate ?? undefined}
            className="small text-ink-2"
          >
            {isCreditCardAccount
              ? t('bankTodayDebtNote', {
                  amount: formatMoney(bankToday, { currency }),
                  date: bankCurrentBalanceDate ? shortDate(bankCurrentBalanceDate, locale) : '',
                })
              : t('bankTodayNote', {
                  amount: formatMoney(bankToday, { currency }),
                  date: bankCurrentBalanceDate ? shortDate(bankCurrentBalanceDate, locale) : '',
                })}
          </p>
          <label className="flex items-start gap-2.5 small text-ink cursor-pointer self-start">
            <input
              type="checkbox"
              data-testid="statement-bank-current-adjust"
              checked={adjustToBankBalance}
              onChange={(e) => onChangeAdjustToBankBalance(e.target.checked)}
              className="h-4.5 w-4.5 accent-action cursor-pointer mt-0.5"
            />
            <span>
              {isCreditCardAccount
                ? t('adjustToBankDebtToday', { amount: formatMoney(bankToday, { currency }) })
                : t('adjustToBankToday', { amount: formatMoney(bankToday, { currency }) })}
            </span>
          </label>
          {actionableTotal > 0 ? (
            <p className="small text-pending">
              {t('adjustKeepsMissing', { count: actionableTotal })}
            </p>
          ) : null}
        </div>
      ) : null}

      {showNotices ? (
        <div className="border-y border-line divide-y divide-line">
          {autoMapped ? (
            <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span data-testid="statement-auto-mapped" className="small text-ink-2">{t('autoMapped')}</span>
              <button
                type="button"
                onClick={onAdjustColumns}
                className="small text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                {t('adjustColumns')}
              </button>
            </div>
          ) : null}

          {preview.alreadyImported ? (
            <div
              role="status"
              data-testid="statement-already-imported-notice"
              className="py-2.5"
            >
              <p className="small font-medium text-pending">
                {t('alreadyImported', { period: periodLabel })}
              </p>
            </div>
          ) : null}

          {hasReadingWarning ? (
            <div
              role="status"
              data-testid="statement-reading-warning"
              data-totals-mismatch={warningSummary.hasTotalsMismatch ? 'true' : 'false'}
              data-unread={warningSummary.unreadableLineCount}
              className="flex items-start gap-2 py-2.5 text-pending"
            >
              <AlertTriangle size={15} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
              <p className="small">{readingWarningText}</p>
            </div>
          ) : warningSummary.hasNoOpeningBalance ? (
            <div
              role="note"
              data-testid="statement-no-opening-note"
              className="py-2.5"
            >
              <p className="small text-ink-2">{t('noteNoOpeningBalance')}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {view.transferLines.length > 0 ? (
        <section aria-label={t('transfersSection', { count: view.transferLines.length })}>
          <div className="flex items-baseline justify-between gap-2 pb-2">
            <h3 className="body-strong text-ink">
              {t('transfersSection', { count: view.transferLines.length })}
            </h3>
          </div>

          <div className="-mx-5 md:mx-0 border-y border-line divide-y divide-line">
            {view.transferLines.map((line) => {
              const checked = selectedIndices.has(line.index)
              const decision = lineDecisions[line.index]
              const isDebit = line.direction === 'debit'
              const isExpanded = expandedRowIndex === line.index
              const joinCandidates = line.joinCandidates ?? []
              const hasJoin = joinCandidates.length > 0
              const ownSorted = sortOwnAccounts(ownTransferAccounts, line.suggestedOwnAccountId)
              const showOwnOption = ownSorted.length > 0
              const showCardOption =
                isDebit &&
                Boolean(line.looksLikeCardPayment) &&
                creditCardAccounts.length > 0 &&
                canSelectCardPayment(line)
              const thirdPartyAllowed = isDebit && canSelectThirdParty(line)
              const activeMode = decision?.mode ?? null
              const optionCount =
                Number(showOwnOption) + Number(showCardOption) + Number(thirdPartyAllowed) + 1

              return (
                <div
                  key={line.index}
                  data-testid="statement-transfer-row"
                  data-line-index={line.index}
                  className={cn(
                    'grid grid-cols-[44px_minmax(0,1fr)] items-start gap-1 py-3 pr-5 pl-1 md:px-1',
                    !checked && 'text-ink-2',
                  )}
                >
                  <label className="flex h-11 w-11 items-center justify-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={t('includeLine', { description: line.description })}
                      onChange={() => handleToggleRow(line.index)}
                      className="h-4.5 w-4.5 accent-action cursor-pointer"
                    />
                  </label>

                  <div className="min-w-0 pt-0.5 flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span
                        className={cn(
                          'min-w-0 body-strong wrap-break-word',
                          checked ? 'text-ink' : 'text-ink-2',
                        )}
                      >
                        {line.description}
                      </span>
                      <Money
                        value={line.amount}
                        currency={currency}
                        size="amount"
                        tone={
                          !checked
                            ? 'muted'
                            : line.direction === 'credit'
                              ? 'income'
                              : 'expense'
                        }
                        sign={line.direction === 'credit' ? 'positive' : 'negative'}
                        className="shrink-0 whitespace-nowrap"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 caption tabular-nums text-ink-2">
                        <span>{shortDate(line.date, locale)}</span>
                        {renderTransferStatusNote(line)}
                      </div>

                      {hasJoin ? (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedRowIndex(isExpanded ? null : line.index)
                          }
                          className="caption font-medium text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                        >
                          {isExpanded ? t('doneAction') : t('changeTransferAction')}
                        </button>
                      ) : null}
                    </div>

                    {!hasJoin && checked ? (
                      <div
                        data-testid="transfer-choice-group"
                        role="group"
                        aria-label={isDebit ? t('askWhereOut') : t('askWhereIn')}
                        className={cn(
                          'mt-1 gap-1.5',
                          optionCount >= 4
                            ? 'grid grid-cols-2 sm:inline-flex sm:flex-wrap w-full sm:w-fit'
                            : 'inline-flex flex-wrap w-fit',
                        )}
                      >
                        {showOwnOption ? (
                          <button
                            type="button"
                            aria-pressed={activeMode === 'own'}
                            onClick={() =>
                              handleDecisionChange(line.index, {
                                mode: 'own',
                                ownAccountId:
                                  decision?.ownAccountId &&
                                  ownSorted.some((a) => a.id === decision.ownAccountId)
                                    ? decision.ownAccountId
                                    : ownSorted[0]?.id ?? null,
                              })
                            }
                            className={cn(
                              'px-2.5 py-1.5 caption font-medium rounded-control border text-center cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                              activeMode === 'own'
                                ? 'border-ink bg-ink text-canvas font-semibold'
                                : 'border-line-strong bg-surface text-ink-2 hover:text-ink hover:border-ink/40',
                            )}
                          >
                            {t('optionOwnAccount')}
                          </button>
                        ) : null}

                        {showCardOption ? (
                          <button
                            type="button"
                            aria-pressed={activeMode === 'card'}
                            onClick={() =>
                              handleDecisionChange(line.index, {
                                mode: 'card',
                                cardAccountId:
                                  decision?.cardAccountId &&
                                  creditCardAccounts.some((c) => c.id === decision.cardAccountId)
                                    ? decision.cardAccountId
                                    : creditCardAccounts[0]?.id ?? null,
                              })
                            }
                            className={cn(
                              'px-2.5 py-1.5 caption font-medium rounded-control border text-center cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                              activeMode === 'card'
                                ? 'border-ink bg-ink text-canvas font-semibold'
                                : 'border-line-strong bg-surface text-ink-2 hover:text-ink hover:border-ink/40',
                            )}
                          >
                            {t('optionMyCard')}
                          </button>
                        ) : null}

                        {thirdPartyAllowed ? (
                          <button
                            type="button"
                            aria-pressed={activeMode === 'third_party'}
                            onClick={() =>
                              handleDecisionChange(line.index, { mode: 'third_party' })
                            }
                            className={cn(
                              'px-2.5 py-1.5 caption font-medium rounded-control border text-center cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                              activeMode === 'third_party'
                                ? 'border-ink bg-ink text-canvas font-semibold'
                                : 'border-line-strong bg-surface text-ink-2 hover:text-ink hover:border-ink/40',
                            )}
                          >
                            {t('optionThirdParty')}
                          </button>
                        ) : null}

                        <button
                          type="button"
                          aria-pressed={activeMode === 'expense'}
                          onClick={() =>
                            handleDecisionChange(line.index, { mode: 'expense' })
                          }
                          className={cn(
                            'px-2.5 py-1.5 caption font-medium rounded-control border text-center cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                            activeMode === 'expense'
                              ? 'border-ink bg-ink text-canvas font-semibold'
                              : 'border-line-strong bg-surface text-ink-2 hover:text-ink hover:border-ink/40',
                          )}
                        >
                          {isDebit ? t('optionExpense') : t('optionIncome')}
                        </button>
                      </div>
                    ) : null}

                    {activeMode === 'own' && showOwnOption && checked && (!hasJoin || isExpanded) ? (
                      <div className="pt-2 border-t border-line flex flex-col gap-1.5">
                        <span className="label">
                          {isDebit ? t('chooseDestinationAccount') : t('chooseSourceAccount')}
                        </span>
                        <div
                          data-testid="transfer-own-account-list"
                          role="listbox"
                          aria-label={isDebit ? t('chooseDestinationAccount') : t('chooseSourceAccount')}
                          className="overflow-hidden rounded-tile border border-line-strong bg-surface divide-y divide-line"
                        >
                          {ownSorted.map((acc) => {
                            const selected = decision?.ownAccountId === acc.id
                            const isSuggested = acc.id === line.suggestedOwnAccountId
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onClick={() =>
                                  handleDecisionChange(line.index, {
                                    mode: 'own',
                                    ownAccountId: acc.id,
                                  })
                                }
                                className={cn(
                                  'w-full px-3 py-2 flex items-center justify-between gap-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                                  selected
                                    ? 'bg-action-wash font-semibold text-ink'
                                    : 'text-ink hover:bg-surface-sunk',
                                )}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    aria-hidden="true"
                                    style={{ backgroundColor: accountSwatchHex(acc) }}
                                    className="h-2.5 w-2.5 rounded-chip shrink-0"
                                  />
                                  <span className="truncate">
                                    {acc.name}
                                    {isSuggested ? ` · ${t('suggestedTag')}` : ''}
                                  </span>
                                </span>
                                <span className="caption text-ink-2 shrink-0">{acc.currency}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {activeMode === 'card' && showCardOption && checked && (!hasJoin || isExpanded) ? (
                      <div className="pt-2 border-t border-line flex flex-col gap-1.5">
                        <span className="label">{t('chooseCardAccount')}</span>
                        <div
                          data-testid="transfer-card-account-list"
                          role="listbox"
                          aria-label={t('chooseCardAccount')}
                          className="overflow-hidden rounded-tile border border-line-strong bg-surface divide-y divide-line"
                        >
                          {creditCardAccounts.map((card) => {
                            const selected = decision?.cardAccountId === card.id
                            return (
                              <button
                                key={card.id}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onClick={() =>
                                  handleDecisionChange(line.index, {
                                    mode: 'card',
                                    cardAccountId: card.id,
                                  })
                                }
                                className={cn(
                                  'w-full px-3 py-2 flex items-center justify-between gap-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                                  selected
                                    ? 'bg-action-wash font-semibold text-ink'
                                    : 'text-ink hover:bg-surface-sunk',
                                )}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    aria-hidden="true"
                                    style={{ backgroundColor: accountSwatchHex(card) }}
                                    className="h-2.5 w-2.5 rounded-chip shrink-0"
                                  />
                                  <span className="truncate">{card.name}</span>
                                </span>
                                <span className="caption text-ink-2 shrink-0">
                                  {card.last_4_digits ? `•••• ${card.last_4_digits}` : card.currency}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                        {line.taxLineIndex != null ? (
                          <span className="caption text-ink-2">{t('taxIncludedInPayment')}</span>
                        ) : null}
                      </div>
                    ) : null}

                    {hasJoin && isExpanded ? (
                      <div
                        data-testid="join-change-tray"
                        className="pt-2 border-t border-line flex flex-col gap-1.5"
                      >
                        <span className="label">{t('chooseTransferKind')}</span>
                        <div
                          role="listbox"
                          aria-label={t('chooseTransferKind')}
                          className="overflow-hidden rounded-tile border border-line-strong bg-surface divide-y divide-line"
                        >
                          {joinCandidates.map((cand) => {
                            const isJoined =
                              activeMode === 'join' && decision?.joinTransactionId === cand.transactionId
                            const isSuggested = cand.transactionId === line.suggestedJoinId
                            return (
                              <button
                                key={cand.transactionId}
                                type="button"
                                role="option"
                                aria-selected={isJoined}
                                onClick={() => {
                                  handleDecisionChange(line.index, {
                                    mode: 'join',
                                    joinTransactionId: cand.transactionId,
                                  })
                                  setExpandedRowIndex(null)
                                }}
                                className={cn(
                                  'w-full px-3 py-2 flex items-center justify-between gap-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                                  isJoined
                                    ? 'bg-action-wash font-semibold text-ink'
                                    : 'text-ink hover:bg-surface-sunk',
                                )}
                              >
                                <span className="min-w-0 truncate">
                                  {t('joinOptionLabel', {
                                    account: cand.accountName,
                                    date: shortDate(cand.date, locale),
                                  })}
                                </span>
                                {isSuggested ? (
                                  <span className="caption font-semibold text-credit shrink-0">
                                    {t('recommendedTag')}
                                  </span>
                                ) : null}
                              </button>
                            )
                          })}

                          {showOwnOption ? (
                            <button
                              type="button"
                              role="option"
                              aria-selected={activeMode === 'own'}
                              onClick={() =>
                                handleDecisionChange(line.index, {
                                  mode: 'own',
                                  ownAccountId: ownSorted[0]?.id ?? null,
                                })
                              }
                              className={cn(
                                'w-full px-3 py-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                                activeMode === 'own'
                                  ? 'bg-action-wash font-semibold text-ink'
                                  : 'text-ink hover:bg-surface-sunk',
                              )}
                            >
                              {t('optionOwnAccount')}
                            </button>
                          ) : null}

                          {showCardOption ? (
                            <button
                              type="button"
                              role="option"
                              aria-selected={activeMode === 'card'}
                              onClick={() =>
                                handleDecisionChange(line.index, {
                                  mode: 'card',
                                  cardAccountId: creditCardAccounts[0]?.id ?? null,
                                })
                              }
                              className={cn(
                                'w-full px-3 py-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                                activeMode === 'card'
                                  ? 'bg-action-wash font-semibold text-ink'
                                  : 'text-ink hover:bg-surface-sunk',
                              )}
                            >
                              {t('optionMyCard')}
                            </button>
                          ) : null}

                          {thirdPartyAllowed ? (
                            <button
                              type="button"
                              role="option"
                              aria-selected={activeMode === 'third_party'}
                              onClick={() => {
                                handleDecisionChange(line.index, { mode: 'third_party' })
                                setExpandedRowIndex(null)
                              }}
                              className={cn(
                                'w-full px-3 py-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                                activeMode === 'third_party'
                                  ? 'bg-action-wash font-semibold text-ink'
                                  : 'text-ink hover:bg-surface-sunk',
                              )}
                            >
                              {t('optionThirdParty')}
                            </button>
                          ) : null}

                          <button
                            type="button"
                            role="option"
                            aria-selected={activeMode === 'expense'}
                            onClick={() => {
                              handleDecisionChange(line.index, { mode: 'expense' })
                              setExpandedRowIndex(null)
                            }}
                            className={cn(
                              'w-full px-3 py-2 text-left small cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
                              activeMode === 'expense'
                                ? 'bg-action-wash font-semibold text-ink'
                                : 'text-ink hover:bg-surface-sunk',
                            )}
                          >
                            {isDebit ? t('optionExpense') : t('optionIncome')}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {view.regularMissingLines.length > 0 ? (
        <section
          aria-label={t('missingSection', { count: view.regularMissingLines.length })}
        >
          <div className="flex items-center justify-between gap-2 pb-2">
            <h3 className="body-strong text-ink">
              {t('missingSection', { count: view.regularMissingLines.length })}
            </h3>
            <button
              type="button"
              onClick={() => {
                setHasUserInteracted(true)
                onToggleBatch(
                  view.regularMissingLines.map((line) => line.index),
                  !allRegularSelected,
                )
              }}
              className="small text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {allRegularSelected ? t('clearSelection') : t('selectAll')}
            </button>
          </div>

          <div className="-mx-5 md:mx-0 border-y border-line divide-y divide-line">
            {view.regularMissingLines.map((line) => {
              const checked = selectedIndices.has(line.index)
              const currentDesc = descriptionOverrides[line.index] ?? line.description
              const currentCatId = categoryOverrides[line.index] ?? null
              const assignedCat = currentCatId ? categoryLabels.get(currentCatId) : null
              const isEditing = expandedRowIndex === line.index

              return (
                <div
                  key={line.index}
                  data-testid="statement-missing-row"
                  data-line-index={line.index}
                  className="group grid grid-cols-[44px_minmax(0,1fr)] items-start gap-1 py-2.5 pr-5 pl-1 md:px-1"
                >
                  <label className="flex h-11 w-11 items-center justify-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={t('includeLine', { description: currentDesc })}
                      onChange={() => handleToggleRow(line.index)}
                      className="h-4.5 w-4.5 accent-action cursor-pointer"
                    />
                  </label>

                  <div className="min-w-0 pt-0.5 flex flex-col gap-1">
                    <button
                      type="button"
                      aria-expanded={isEditing}
                      aria-label={t('editLineLabel', { description: currentDesc })}
                      onClick={() =>
                        setExpandedRowIndex(isEditing ? null : line.index)
                      }
                      className="w-full text-left flex flex-col gap-0.5 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span
                          className={cn(
                            'min-w-0 body-strong wrap-break-word',
                            checked ? 'text-ink' : 'text-ink-2',
                          )}
                        >
                          {currentDesc}
                        </span>
                        <Money
                          value={line.amount}
                          currency={currency}
                          size="amount"
                          tone={
                            !checked
                              ? 'muted'
                              : line.direction === 'credit'
                                ? 'income'
                                : 'expense'
                          }
                          sign={line.direction === 'credit' ? 'positive' : 'negative'}
                          className="shrink-0 whitespace-nowrap"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3 caption text-ink-2 tabular-nums">
                        <span className="truncate">
                          {shortDate(line.date, locale)}
                          {assignedCat ? ` · ${assignedCat}` : ''}
                        </span>
                        <span
                          className={cn(
                            'underline underline-offset-3 shrink-0 transition-opacity duration-150',
                            isEditing
                              ? 'opacity-100 text-ink'
                              : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100',
                          )}
                        >
                          {isEditing ? t('closeEditHint') : t('editHint')}
                        </span>
                      </div>
                    </button>

                    {isEditing ? (
                      <div
                        data-testid="missing-edit-tray"
                        className="mt-2 pt-2.5 border-t border-line grid grid-cols-1 sm:grid-cols-[1.2fr_1fr] gap-2"
                      >
                        <TextInput
                          aria-label={t('lineDescription')}
                          value={currentDesc}
                          onChange={(e) => onChangeDescription(line.index, e.target.value)}
                        />
                        <SearchSelect
                          aria-label={t('lineCategory')}
                          placeholder={t('lineCategory')}
                          value={currentCatId ?? ''}
                          options={categoryOptions}
                          onChange={(val) => onChangeCategory(line.index, val || null)}
                        />
                      </div>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ) : null}

      {view.coveredLines.length > 0 || view.extraLines.length > 0 || view.matchedLines.length > 0 ? (
        <div className="divide-y divide-line border-t border-line">
          {view.coveredLines.length > 0 ? (
          <div data-testid="statement-covered-section">
            <button
              type="button"
              aria-expanded={showCovered}
              onClick={() =>
                setSectionOverride((prev) => ({ ...prev, covered: !showCovered }))
              }
              className="flex w-full items-center justify-between gap-2 py-3 small font-semibold text-ink-2 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              <span>{t('coveredSection', { count: view.coveredLines.length })}</span>
              <span className="inline-flex items-center gap-1 caption font-medium">
                {showCovered ? t('hideMatched') : t('showMatched')}
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  className={cn(showCovered && 'rotate-180')}
                  aria-hidden="true"
                />
              </span>
            </button>

            {showCovered ? (
              <div className="pb-3">
                <p className="small text-ink-2 mb-2.5">
                  {preview.coveredUntil
                    ? t('coveredNote', {
                        date: shortDate(preview.coveredUntil, locale),
                      })
                    : t('coveredNoteNoDate')}
                </p>
                <div className="-mx-5 md:mx-0 border-t border-line divide-y divide-line">
                  {view.coveredLines.map((line) => (
                    <div
                      key={line.index}
                      className="px-5 md:px-1 py-2.5 flex flex-col gap-0.5"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 small text-ink-2 wrap-break-word">
                          {line.description}
                        </span>
                        <Money
                          value={line.amount}
                          currency={currency}
                          size="small"
                          tone={line.direction === 'credit' ? 'income' : 'muted'}
                          sign={line.direction === 'credit' ? 'positive' : 'negative'}
                          className="shrink-0 whitespace-nowrap"
                        />
                      </div>
                      <span className="caption text-ink-2 tabular-nums">
                        {shortDate(line.date, locale)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {view.extraLines.length > 0 ? (
          <div data-testid="statement-extra-section">
            <button
              type="button"
              aria-expanded={showExtra}
              onClick={() =>
                setSectionOverride((prev) => ({ ...prev, extra: !showExtra }))
              }
              className="flex w-full items-center justify-between gap-2 py-3 small font-semibold text-ink-2 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              <span>{t('extraSection', { count: view.extraLines.length })}</span>
              <span className="inline-flex items-center gap-1 caption font-medium">
                {showExtra ? t('hideMatched') : t('showMatched')}
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  className={cn(showExtra && 'rotate-180')}
                  aria-hidden="true"
                />
              </span>
            </button>

            {showExtra ? (
              <div className="pb-3">
                <p className="small text-ink-2 mb-2.5">{t('extraNote')}</p>
                <div className="-mx-5 md:mx-0 border-t border-line divide-y divide-line">
                  {view.extraLines.map((extra) => (
                    <div
                      key={extra.id}
                      className="px-5 md:px-1 py-2.5 flex flex-col gap-0.5"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 small font-medium text-ink wrap-break-word">
                          {extra.description}
                        </span>
                        <Money
                          value={extra.amount}
                          currency={currency}
                          size="small"
                          tone={extra.direction === 'credit' ? 'income' : 'expense'}
                          sign={extra.direction === 'credit' ? 'positive' : 'negative'}
                          className="shrink-0 whitespace-nowrap"
                        />
                      </div>
                      <span className="caption text-ink-2 tabular-nums">
                        {shortDate(extra.date, locale)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {view.matchedLines.length > 0 ? (
          <div data-testid="statement-matched-section">
            <button
              type="button"
              aria-expanded={showMatched}
              onClick={() =>
                setSectionOverride((prev) => ({ ...prev, matched: !showMatched }))
              }
              className="flex w-full items-center justify-between gap-2 py-3 small font-semibold text-ink-2 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              <span>{t('matchedSection', { count: view.matchedLines.length })}</span>
              <span className="inline-flex items-center gap-1 caption font-medium">
                {showMatched ? t('hideMatched') : t('showMatched')}
                <ChevronDown
                  size={14}
                  strokeWidth={2}
                  className={cn(showMatched && 'rotate-180')}
                  aria-hidden="true"
                />
              </span>
            </button>

            {showMatched ? (
              <div className="pb-3">
                <div className="-mx-5 md:mx-0 border-t border-line divide-y divide-line">
                  {view.matchedLines.map((line) => (
                    <div
                      key={line.index}
                      className="grid grid-cols-[18px_minmax(0,1fr)] items-start gap-2.5 px-5 md:px-1 py-2.5"
                    >
                      <Check
                        size={14}
                        strokeWidth={2.5}
                        className="mt-0.5 text-credit"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="min-w-0 small text-ink wrap-break-word">
                            {line.description}
                          </span>
                          <Money
                            value={line.amount}
                            currency={currency}
                            size="small"
                            tone={line.direction === 'credit' ? 'income' : 'expense'}
                            sign={line.direction === 'credit' ? 'positive' : 'negative'}
                            className="shrink-0 whitespace-nowrap"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 caption text-ink-2 tabular-nums">
                          <span>{shortDate(line.date, locale)}</span>
                          {line.status === 'matched_tax' ? (
                            <span data-testid="statement-matched-tax">· {t('dgiiIncluded')}</span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        </div>
      ) : null}

      {applyError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 border-y border-debit py-2.5 small text-debit"
        >
          <AlertCircle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{applyError}</span>
        </div>
      ) : null}

      <div
        data-testid="review-footer-bar"
        className="border-t border-line pt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      >
        {actionableTotal > 0 ? (
          <>
            <div className="min-w-0 flex flex-col">
              <span className="small font-semibold text-ink tabular-nums">
                {t('footerToApply', { count: view.selectedCount })}
              </span>
              {view.projection ? (
                <span
                  className={cn(
                    'caption tabular-nums',
                    view.projection.isReconciled ? 'text-credit' : 'text-pending',
                  )}
                >
                  {view.projection.isReconciled
                    ? t('footerReconciles')
                    : t('gapLabel', {
                        amount: formatMoney(view.projection.absGap, { currency }),
                      })}
                </span>
              ) : (
                <span className="caption text-ink-2">{fileName}</span>
              )}
            </div>

            <Button
              variant="primary"
              data-testid="statement-apply-btn"
              data-count={view.selectedCount}
              disabled={!view.canApply}
              loading={isApplying}
              onClick={onApply}
              className="w-full sm:w-auto shrink-0"
            >
              {isApplying ? t('applying') : t('applyAction', { count: view.selectedCount })}
            </Button>
          </>
        ) : (
          <>
            <div className="min-w-0 flex flex-col">
              <span className="small font-semibold text-ink">{t('footerNothingToAdd')}</span>
              <span
                className={cn(
                  'caption',
                  view.headlineKind === 'all_covered' ? 'text-ink-2' : 'text-credit',
                )}
              >
                {view.headlineKind === 'all_covered'
                  ? t('footerAllCovered')
                  : t('footerUpToDate')}
              </span>
            </div>

            {doneAction ? (
              <Button
                data-testid="statement-mail-done"
                loading={doneAction.loading}
                onClick={doneAction.onClick}
                className="w-full sm:w-auto shrink-0"
              >
                {doneAction.label}
              </Button>
            ) : onChangeFile ? (
              <Button
                variant="secondary"
                data-testid="statement-change-file-btn"
                onClick={onChangeFile}
                className="w-full sm:w-auto shrink-0"
              >
                {t('chooseAnotherFile')}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
