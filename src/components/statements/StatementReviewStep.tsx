'use client'

import { useMemo, useState } from 'react'
import { AlertCircle, AlertTriangle, Check, ChevronDown } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import type { CategoryTree } from '@/types'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import {
  buildStatementReviewView,
  classifyStatementWarnings,
} from '@/features/statements/core/review-view'
import type { StatementCurrency, StatementPreview } from '@/features/statements/core/types'
import { Button, Money, formatMoney } from '@/components/atoms'
import { SearchSelect, TextInput, type SearchSelectOption } from '@/components/molecules'

export interface StatementReviewStepProps {
  fileName: string
  periodStart: string
  periodEnd: string
  currency: StatementCurrency
  preview: StatementPreview
  warnings?: readonly string[]
  autoMapped: boolean
  categories: CategoryTree[]
  selectedIndices: ReadonlySet<number>
  categoryOverrides: Readonly<Record<number, string | null>>
  descriptionOverrides: Readonly<Record<number, string>>
  onToggleIndex: (index: number) => void
  onSelectAll: () => void
  onClearAll: () => void
  onChangeCategory: (index: number, categoryId: string | null) => void
  onChangeDescription: (index: number, description: string) => void
  onAdjustColumns: () => void
  onChangeFile: () => void
  onBackToAccounts: () => void
  onApply: () => void
  isApplying: boolean
  applyError: string | null
}

/** Step 3: honest statement comparison ledger flat over --canvas with on-demand row editing. */
export function StatementReviewStep({
  fileName,
  periodStart,
  periodEnd,
  currency,
  preview,
  warnings,
  autoMapped,
  categories,
  selectedIndices,
  categoryOverrides,
  descriptionOverrides,
  onToggleIndex,
  onSelectAll,
  onClearAll,
  onChangeCategory,
  onChangeDescription,
  onAdjustColumns,
  onChangeFile,
  onBackToAccounts,
  onApply,
  isApplying,
  applyError,
}: StatementReviewStepProps) {
  const t = useTranslations('statements.review')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE

  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [showMatched, setShowMatched] = useState(false)

  const view = useMemo(
    () => buildStatementReviewView(preview, selectedIndices),
    [preview, selectedIndices],
  )
  const warningSummary = useMemo(() => classifyStatementWarnings(warnings), [warnings])
  const hasReadingWarning =
    warningSummary.hasTotalsMismatch || warningSummary.unreadableLineCount > 0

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
  const allSelected =
    view.missingLines.length > 0 && view.selectedCount === view.missingLines.length

  let headlineText = ''
  let subtitleText = ''
  let headlineClass = 'text-ink'

  if (view.headlineKind === 'reconciles') {
    headlineText = t('headlineReconciles')
    headlineClass = 'text-credit'
    subtitleText = t('subtitleReconciles', {
      balance: formatMoney(preview.balance?.closingBalance ?? 0, { currency }),
    })
  } else if (view.headlineKind === 'missing_no_balance') {
    headlineText = t('headlineMissing', { count: view.missingLines.length })
    subtitleText = t('subtitleNoBalance')
  } else if (view.headlineKind === 'up_to_date_no_balance') {
    headlineText = t('headlineUpToDateNoBalance')
    headlineClass = 'text-credit'
    subtitleText = t('subtitleNoBalance')
  } else if (view.headlineKind === 'missing_with_balance' && preview.balance) {
    headlineText = t('headlineMissing', { count: view.missingLines.length })
    const diff = formatMoney(Math.abs(preview.balance.difference), { currency })
    subtitleText = preview.balance.reconcilesAfterMissing
      ? t('subtitleDifferenceReconciles', { difference: diff })
      : t('subtitleDifferenceRemains', {
          difference: diff,
          projected: formatMoney(Math.abs(preview.balance.projectedDifference), { currency }),
        })
  } else if (preview.balance) {
    headlineText = t('headlineMismatchNoMissing')
    const diff = formatMoney(Math.abs(preview.balance.difference), { currency })
    subtitleText = t('subtitleDifferenceRemains', { difference: diff, projected: diff })
  }

  return (
    <div data-testid="statement-review-step" className="flex flex-col gap-5">
      {autoMapped ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
          <span className="small text-ink-2">{t('autoMapped')}</span>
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
        <div className="border-b border-line pb-2.5">
          <p className="small font-medium text-pending">
            {t('alreadyImported', { period: periodLabel })}
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="label">
            {fileName} ({periodLabel})
          </p>
          <h2 className={`title-l md:money-xl mt-1 ${headlineClass}`}>{headlineText}</h2>
          <p className="small text-ink-2 mt-1">{subtitleText}</p>
        </div>

        {preview.balance ? (
          <div className="small text-ink-2 tabular-nums text-left sm:text-right">
            <div>
              {t('statementClosing')}{' '}
              <strong className="font-semibold text-ink">
                {formatMoney(preview.balance.closingBalance, { currency })}
              </strong>
            </div>
            <div>
              {t('ybankClosing')}{' '}
              <strong className="font-semibold text-ink">
                {formatMoney(preview.balance.ybankBalanceAtEnd, { currency })}
              </strong>
            </div>
          </div>
        ) : null}
      </div>

      {hasReadingWarning ? (
        <div
          role="status"
          data-testid="statement-reading-warning"
          className="flex items-start gap-2 border-y border-line py-2.5 text-pending"
        >
          <AlertTriangle size={15} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <p className="small">{readingWarningText}</p>
        </div>
      ) : warningSummary.hasNoOpeningBalance ? (
        <div
          role="note"
          data-testid="statement-no-opening-note"
          className="border-y border-line py-2.5"
        >
          <p className="small text-ink-2">{t('noteNoOpeningBalance')}</p>
        </div>
      ) : null}

      {view.missingLines.length > 0 ? (
        <section aria-label={t('missingSection', { count: view.missingLines.length })}>
          <div className="flex items-center justify-between gap-2 pb-2">
            <h3 className="body-strong text-ink">
              {t('missingSection', { count: view.missingLines.length })}
            </h3>
            <button
              type="button"
              onClick={allSelected ? onClearAll : onSelectAll}
              className="small text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {allSelected ? t('clearSelection') : t('selectAll')}
            </button>
          </div>

          <div className="-mx-5 md:mx-0 border-y border-line bg-surface divide-y divide-line">
            {view.missingLines.map((line) => {
              const checked = selectedIndices.has(line.index)
              const currentDesc = descriptionOverrides[line.index] ?? line.description
              const currentCatId = categoryOverrides[line.index] ?? null
              const catLabel = currentCatId
                ? (categoryLabels.get(currentCatId) ?? t('noCategory'))
                : t('noCategory')
              const isEditing = editingIndex === line.index

              return (
                <div
                  key={line.index}
                  data-testid="statement-missing-row"
                  className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-1 py-2.5 pr-4 pl-1 sm:px-3"
                >
                  <label className="flex h-11 w-11 items-center justify-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={t('includeLine', { description: currentDesc })}
                      onChange={() => onToggleIndex(line.index)}
                      className="h-4.5 w-4.5 accent-action cursor-pointer"
                    />
                  </label>

                  <div className="min-w-0 pt-0.5 flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 body-strong text-ink wrap-break-word">
                        {currentDesc}
                      </span>
                      <Money
                        value={line.amount}
                        currency={currency}
                        size="amount"
                        tone={line.direction === 'credit' ? 'income' : 'expense'}
                        sign={line.direction === 'credit' ? 'positive' : 'negative'}
                        className="shrink-0 whitespace-nowrap"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="nav text-ink-2 tabular-nums">
                        {shortDate(line.date, locale)}
                      </span>

                      <button
                        type="button"
                        aria-expanded={isEditing}
                        aria-label={t('editLineLabel', { description: currentDesc })}
                        onClick={() => setEditingIndex(isEditing ? null : line.index)}
                        className="inline-flex items-center gap-1 py-0.5 nav text-ink-2 hover:text-ink hover:underline underline-offset-2 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
                      >
                        <span>{catLabel}</span>
                        <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>

                    {isEditing ? (
                      <div className="mt-2 pt-2.5 border-t border-line grid grid-cols-1 sm:grid-cols-[1.2fr_1fr] gap-2">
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

      {view.extraLines.length > 0 ? (
        <details open className="group">
          <summary className="flex flex-wrap items-center justify-between gap-2 py-2 body-strong text-ink-2 cursor-pointer list-none">
            <span>{t('extraSection', { count: view.extraLines.length })}</span>
            <span className="nav font-normal text-ink-2">{t('extraHint')}</span>
          </summary>

          <div className="-mx-5 md:mx-0 border-y border-line bg-surface divide-y divide-line opacity-80">
            {view.extraLines.map((extra) => (
              <div
                key={extra.id}
                className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 py-2.5 px-4 sm:px-3"
              >
                <span className="mt-1.5 h-1.5 w-1.5 rounded-chip bg-pending" aria-hidden="true" />
                <div className="min-w-0 flex flex-col gap-0.5">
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
                  <span className="nav text-ink-2 tabular-nums">
                    {shortDate(extra.date, locale)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}

      {view.matchedLines.length > 0 ? (
        <div>
          <button
            type="button"
            aria-expanded={showMatched}
            onClick={() => setShowMatched((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 py-2 body-strong text-ink-2 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <span>{t('matchedSection', { count: view.matchedLines.length })}</span>
            <span className="inline-flex items-center gap-1 nav font-normal">
              {showMatched ? t('hideMatched') : t('showMatched')}
              <ChevronDown
                size={14}
                strokeWidth={2}
                className={showMatched ? 'rotate-180 transition-transform' : 'transition-transform'}
                aria-hidden="true"
              />
            </span>
          </button>

          {showMatched ? (
            <div className="-mx-5 md:mx-0 border-y border-line bg-surface divide-y divide-line opacity-75">
              {view.matchedLines.map((line) => (
                <div
                  key={line.index}
                  className="grid grid-cols-[20px_minmax(0,1fr)] items-start gap-2 py-2.5 px-4 sm:px-3"
                >
                  <Check size={14} strokeWidth={2.5} className="mt-1 text-credit" aria-hidden="true" />
                  <div className="min-w-0 flex flex-col gap-1">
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="nav text-ink-2 tabular-nums">
                        {shortDate(line.date, locale)}
                      </span>
                      {line.status === 'matched_tax' ? (
                        <span className="rounded-chip border border-line px-1.5 py-0.5 nav text-ink-2">
                          {t('dgiiIncluded')}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {applyError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-control border border-debit bg-surface px-3 py-2.5 small text-debit"
        >
          <AlertCircle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{applyError}</span>
        </div>
      ) : null}

      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-line pt-4">
        <button
          type="button"
          onClick={onChangeFile}
          className="py-2 small font-medium text-ink-2 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          {t('changeFile')}
        </button>

        {view.missingLines.length > 0 ? (
          <Button
            variant="primary"
            data-testid="statement-apply-btn"
            disabled={!view.canApply}
            loading={isApplying}
            onClick={onApply}
            className="w-full sm:w-auto"
          >
            {isApplying ? t('applying') : t('applyAction', { count: view.selectedCount })}
          </Button>
        ) : (
          <Button variant="secondary" onClick={onBackToAccounts} className="w-full sm:w-auto">
            {t('noChangesApply')}
          </Button>
        )}
      </div>
    </div>
  )
}
