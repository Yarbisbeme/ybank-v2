'use client'

import { useState } from 'react'
import { AlertCircle, ArrowLeft, ChevronDown, ChevronUp, FileSpreadsheet } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import type { SpreadsheetBuildResult } from '@/features/statements/core/spreadsheet'
import type { SpreadsheetColumnMap, StatementCurrency } from '@/features/statements/core/types'
import { Button, Money } from '@/components/atoms'
import { EmptyState, SearchSelect, Segmented } from '@/components/molecules'

export interface StatementMappingStepProps {
  fileName: string
  currency: StatementCurrency
  sheetNames: string[]
  activeSheetName: string
  onSelectSheet: (sheetName: string) => void
  columns: string[]
  columnMap: SpreadsheetColumnMap
  onChangeMap: (next: SpreadsheetColumnMap) => void
  buildResult: SpreadsheetBuildResult
  isComparing: boolean
  compareError: string | null
  onBack: () => void
  onCompare: () => void
}

const NO_COLUMN_ID = '__none__'

/** Step 2: flat column verification and 5-row semantic table preview over --canvas. */
export function StatementMappingStep({
  fileName,
  currency,
  sheetNames,
  activeSheetName,
  onSelectSheet,
  columns,
  columnMap,
  onChangeMap,
  buildResult,
  isComparing,
  compareError,
  onBack,
  onCompare,
}: StatementMappingStepProps) {
  const t = useTranslations('statements.steps')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE
  const [showSkipped, setShowSkipped] = useState(false)

  const amountMode: 'single' | 'split' =
    columnMap.debitColumn || columnMap.creditColumn ? 'split' : 'single'

  const colOptions = columns.map((c) => ({ id: c, label: c }))
  const optionalColOptions = [{ id: NO_COLUMN_ID, label: t('noColumn') }, ...colOptions]

  const dateFormatOptions: Array<{
    id: NonNullable<SpreadsheetColumnMap['dateFormat']>
    label: string
  }> = [
    { id: 'DD/MM/YYYY', label: t('dateFormatDDMMYYYY') },
    { id: 'YYYY-MM-DD', label: t('dateFormatYYYYMMDD') },
    { id: 'MM/DD/YYYY', label: t('dateFormatMMDDYYYY') },
  ]

  const previewRows = buildResult.lines.slice(0, 5)
  const skipped = buildResult.skippedRows

  const handleAmountModeChange = (nextMode: 'single' | 'split') => {
    if (nextMode === 'split') {
      const debitCol = columnMap.debitColumn ?? columns[0] ?? null
      const creditCol = columnMap.creditColumn ?? columns[1] ?? columns[0] ?? null
      onChangeMap({
        ...columnMap,
        amountColumn: null,
        debitColumn: debitCol,
        creditColumn: creditCol,
      })
    } else {
      onChangeMap({
        ...columnMap,
        amountColumn: columnMap.amountColumn ?? columnMap.debitColumn ?? columns[0] ?? null,
        debitColumn: null,
        creditColumn: null,
      })
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-line pb-3">
        <div className="min-w-0">
          <h2 className="title text-ink">{t('mapColumnsTitle')}</h2>
          <p className="small text-ink-2 mt-0.5 break-words">
            {t('mapSummary', {
              fileName,
              row: columnMap.headerRow + 1,
              count: buildResult.validCount,
            })}
          </p>
        </div>

        {sheetNames.length > 1 ? (
          <Segmented
            size="sm"
            aria-label={t('sheetPicker')}
            value={activeSheetName}
            onChange={onSelectSheet}
            options={sheetNames.map((name) => ({ value: name, label: name }))}
          />
        ) : null}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div className="flex flex-col gap-1.5 min-w-0">
          <span className="label">{t('dateColumn')}</span>
          <SearchSelect
            id="map-date-col"
            aria-label={t('dateColumn')}
            value={columnMap.dateColumn}
            options={colOptions}
            onChange={(val) => onChangeMap({ ...columnMap, dateColumn: val })}
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <span className="label">{t('descriptionColumn')}</span>
          <SearchSelect
            id="map-desc-col"
            aria-label={t('descriptionColumn')}
            value={columnMap.descriptionColumn}
            options={colOptions}
            onChange={(val) => onChangeMap({ ...columnMap, descriptionColumn: val })}
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <span className="label">{t('amountMode')}</span>
          <Segmented
            size="sm"
            aria-label={t('amountMode')}
            value={amountMode}
            onChange={handleAmountModeChange}
            options={[
              { value: 'single', label: t('singleAmountMode') },
              { value: 'split', label: t('splitAmountMode') },
            ]}
          />
        </div>

        <div className="flex flex-col gap-1.5 min-w-0">
          <span className="label">{t('dateFormat')}</span>
          <SearchSelect
            id="map-date-format"
            aria-label={t('dateFormat')}
            value={columnMap.dateFormat ?? 'DD/MM/YYYY'}
            options={dateFormatOptions}
            onChange={(val) =>
              onChangeMap({
                ...columnMap,
                dateFormat: val as SpreadsheetColumnMap['dateFormat'],
              })
            }
          />
        </div>

        {amountMode === 'split' ? (
          <>
            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="label">{t('debitColumn')}</span>
              <SearchSelect
                id="map-debit-col"
                aria-label={t('debitColumn')}
                value={columnMap.debitColumn ?? ''}
                options={colOptions}
                onChange={(val) => onChangeMap({ ...columnMap, debitColumn: val })}
              />
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="label">{t('creditColumn')}</span>
              <SearchSelect
                id="map-credit-col"
                aria-label={t('creditColumn')}
                value={columnMap.creditColumn ?? ''}
                options={colOptions}
                onChange={(val) => onChangeMap({ ...columnMap, creditColumn: val })}
              />
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="label">{t('amountColumn')}</span>
              <SearchSelect
                id="map-amount-col"
                aria-label={t('amountColumn')}
                value={columnMap.amountColumn ?? ''}
                options={colOptions}
                onChange={(val) => onChangeMap({ ...columnMap, amountColumn: val })}
              />
            </div>

            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="label">{t('referenceColumn')}</span>
              <SearchSelect
                id="map-ref-col"
                aria-label={t('referenceColumn')}
                value={columnMap.referenceColumn ?? NO_COLUMN_ID}
                options={optionalColOptions}
                onChange={(val) =>
                  onChangeMap({
                    ...columnMap,
                    referenceColumn: val === NO_COLUMN_ID ? null : val,
                  })
                }
              />
            </div>
          </>
        )}
      </div>

      {skipped.length > 0 ? (
        <div className="border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="small font-medium text-pending">
              {t('skippedWarning', { count: skipped.length })}
            </span>
            <button
              type="button"
              onClick={() => setShowSkipped((prev) => !prev)}
              className="inline-flex items-center gap-1 small text-ink-2 underline underline-offset-4 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {showSkipped ? t('hideSkipped') : t('showSkipped')}
              {showSkipped ? (
                <ChevronUp size={14} strokeWidth={2} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
              )}
            </button>
          </div>

          {showSkipped ? (
            <ul className="mt-2 flex flex-col gap-1 small text-ink-2 tabular-nums">
              {skipped.slice(0, 10).map((row) => (
                <li key={row.rowNumber}>
                  {t('skippedRowDetail', {
                    row: row.rowNumber,
                    date: row.rawDate || '—',
                    description: row.rawDescription || '—',
                  })}{' '}
                  ({row.reason === 'invalid_date' ? t('skippedReasonDate') : t('skippedReasonAmount')})
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {previewRows.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="label">{t('previewHeading', { count: previewRows.length })}</h3>
          <div className="overflow-x-auto rounded-tile border border-line bg-surface">
            <table className="w-full min-w-110 border-collapse text-left">
              <thead>
                <tr className="border-b border-line-strong bg-canvas">
                  <th scope="col" className="px-3 py-2 nav font-medium text-ink-2">
                    {t('colDate')}
                  </th>
                  <th scope="col" className="px-3 py-2 nav font-medium text-ink-2">
                    {t('colDescription')}
                  </th>
                  <th scope="col" className="px-3 py-2 nav font-medium text-ink-2 text-right">
                    {t('colAmount', { currency })}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {previewRows.map((row) => (
                  <tr key={row.index}>
                    <td className="px-3 py-2.5 small text-ink-2 tabular-nums whitespace-nowrap">
                      {shortDate(row.date, locale)}
                    </td>
                    <td className="px-3 py-2.5 small text-ink">{row.description}</td>
                    <td className="px-3 py-2.5 small text-right whitespace-nowrap">
                      <Money
                        value={row.amount}
                        currency={currency}
                        size="small"
                        tone={row.direction === 'credit' ? 'income' : 'expense'}
                        sign={row.direction === 'credit' ? 'positive' : 'negative'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-panel border border-line bg-surface">
          <EmptyState
            icon={<FileSpreadsheet size={24} strokeWidth={2} />}
            title={t('noValidRowsTitle')}
            description={t('noValidRowsBody')}
          />
        </div>
      )}

      {compareError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-control border border-debit bg-surface px-3 py-2.5 small text-debit"
        >
          <AlertCircle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{compareError}</span>
        </div>
      ) : null}

      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-line pt-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center justify-center gap-1.5 py-2 small font-medium text-ink-2 hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
        >
          <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
          {t('chooseAnotherFile')}
        </button>

        <Button
          variant="primary"
          disabled={buildResult.validCount === 0}
          loading={isComparing}
          onClick={onCompare}
          className="w-full sm:w-auto"
        >
          {isComparing ? t('comparing') : t('compareAction')}
        </Button>
      </div>
    </div>
  )
}
