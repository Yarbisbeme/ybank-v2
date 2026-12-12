'use client'

import { useState } from 'react'
import { useTheme } from '@teispace/next-themes'
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
} from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import {
  formatAmountColumnLabel,
  getAmountMode,
  resolveMappingTrayMode,
  resolveSpotlightField,
  toggleMappingField,
  type MappingColumnField,
  type RequestedMappingField,
} from '@/features/statements/core/mapping-view'
import type { SpreadsheetBuildResult } from '@/features/statements/core/spreadsheet'
import type { SpreadsheetColumnMap, StatementCurrency } from '@/features/statements/core/types'
import { Button, Money } from '@/components/atoms'
import { EmptyState, SearchSelect, Segmented } from '@/components/molecules'
import { hexToWash, resolveCardHex } from '@/components/organisms'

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
  openedFromReview?: boolean
  accountColor?: string | null
  onBack: () => void
  onCompare: () => void
}

const NO_COLUMN_ID = '__none__'

/** Step 2: tactile column rail + live flat 5-row ledger over --canvas. */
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
  openedFromReview = false,
  accountColor = null,
  onBack,
  onCompare,
}: StatementMappingStepProps) {
  const t = useTranslations('statements.steps')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'

  const [requestedField, setRequestedField] = useState<RequestedMappingField>('auto')
  const [hoverField, setHoverField] = useState<MappingColumnField | null>(null)
  const [showSkipped, setShowSkipped] = useState(false)

  const validCount = buildResult.validCount
  const amountMode = getAmountMode(columnMap)
  const dateFormat = columnMap.dateFormat ?? 'DD/MM/YYYY'

  const trayMode = resolveMappingTrayMode({
    requested: requestedField,
    validCount,
    openedFromReview,
  })
  const spotlightField = resolveSpotlightField({ hoverField, trayMode })
  const spotlightWash = hexToWash(
    resolveCardHex(accountColor || undefined),
    isDark ? 0.18 : 0.09,
  )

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

  const amountColumnSummary = formatAmountColumnLabel(columnMap, t('noColumn'))

  const periodLabel =
    buildResult.periodStart && buildResult.periodEnd
      ? `${shortDate(buildResult.periodStart, locale)} – ${shortDate(buildResult.periodEnd, locale)}`
      : null

  const heroTitle =
    validCount > 0
      ? t('readyMovementsCount', { count: validCount })
      : t('noReadableMovements')

  const heroSubtitle =
    validCount === 0
      ? t('readFromFileEmpty', { fileName })
      : periodLabel
        ? t('readFromFileWithPeriod', { fileName, period: periodLabel })
        : t('readFromFile', { fileName })

  const spotlightHint =
    spotlightField === 'date'
      ? t('showingColumnHint', { column: columnMap.dateColumn })
      : spotlightField === 'description'
        ? t('showingColumnHint', { column: columnMap.descriptionColumn })
        : spotlightField === 'amount'
          ? t('showingColumnHint', { column: amountColumnSummary })
          : null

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

  const handleSelectDateFormat = (next: NonNullable<SpreadsheetColumnMap['dateFormat']>) => {
    onChangeMap({ ...columnMap, dateFormat: next })
  }

  return (
    <div data-testid="statement-mapping" className="flex flex-col gap-3.5 md:gap-4">
      {/* Editorial Protagonist Band directly over --canvas */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0">
          <h2
            data-testid="mapping-hero-title"
            data-count={validCount}
            className="font-display text-[22px] sm:text-[26px] leading-[1.15] font-bold tracking-tight text-ink tabular-nums"
          >
            {heroTitle}
          </h2>
          <p className="small text-ink-2 mt-0.5 break-words">{heroSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3.5">
          {sheetNames.length > 1 ? (
            <Segmented
              size="sm"
              aria-label={t('sheetPicker')}
              value={activeSheetName}
              onChange={onSelectSheet}
              options={sheetNames.map((name) => ({ value: name, label: name }))}
            />
          ) : null}

          {validCount > 0 && trayMode === null ? (
            <button
              type="button"
              data-testid="mapping-adjust-btn"
              onClick={() => setRequestedField('amount')}
              className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t('adjustColumnsAction')}
            </button>
          ) : null}
        </div>
      </div>

      {/* Tactile Column Rail crowning the live ledger (hidden when 0 valid rows) */}
      {validCount > 0 ? (
        <div
          data-testid="mapping-column-rail"
          role="group"
          aria-label={t('columnsRailLabel')}
          className="grid grid-cols-3 md:grid-cols-[204px_minmax(0,1fr)_216px] gap-1.5 md:gap-2 items-stretch"
        >
          <button
            type="button"
            data-testid="mapping-col-date"
            aria-expanded={trayMode === 'date'}
            onMouseEnter={() => setHoverField('date')}
            onMouseLeave={() => setHoverField(null)}
            onClick={() => setRequestedField(toggleMappingField(trayMode, 'date'))}
            className={cn(
              'min-w-0 overflow-hidden text-left flex items-center justify-between gap-1 md:gap-2 px-2 py-1.5 md:px-3 md:py-2 rounded-control border cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              trayMode === 'date'
                ? 'border-action bg-action-wash'
                : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <span className="min-w-0 flex-1 flex flex-col gap-0.5">
              <span
                className={cn(
                  'flex items-center gap-1.5 text-[11px] leading-[14px] font-semibold min-w-0',
                  trayMode === 'date' ? 'text-action' : 'text-ink-2',
                )}
              >
                <span>{t('colDate')}</span>
                <span className="hidden md:inline shrink-0 font-mono text-[10px] leading-[13px] px-1 rounded-chip border border-line bg-canvas text-ink-2">
                  {dateFormat}
                </span>
              </span>
              <span className="truncate text-xs md:text-[13px] leading-[17px] font-semibold text-ink">
                {columnMap.dateColumn}
              </span>
            </span>
            <ChevronDown
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className={cn(
                'shrink-0 transition-transform duration-150',
                trayMode === 'date' ? 'rotate-180 text-action' : 'text-ink-2',
              )}
            />
          </button>

          <button
            type="button"
            data-testid="mapping-col-description"
            aria-expanded={trayMode === 'description'}
            onMouseEnter={() => setHoverField('description')}
            onMouseLeave={() => setHoverField(null)}
            onClick={() => setRequestedField(toggleMappingField(trayMode, 'description'))}
            className={cn(
              'min-w-0 overflow-hidden text-left flex items-center justify-between gap-1 md:gap-2 px-2 py-1.5 md:px-3 md:py-2 rounded-control border cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              trayMode === 'description'
                ? 'border-action bg-action-wash'
                : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <span className="min-w-0 flex-1 flex flex-col gap-0.5">
              <span
                className={cn(
                  'text-[11px] leading-[14px] font-semibold',
                  trayMode === 'description' ? 'text-action' : 'text-ink-2',
                )}
              >
                {t('colDescription')}
              </span>
              <span className="truncate text-xs md:text-[13px] leading-[17px] font-semibold text-ink">
                {columnMap.descriptionColumn}
              </span>
            </span>
            <ChevronDown
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className={cn(
                'shrink-0 transition-transform duration-150',
                trayMode === 'description' ? 'rotate-180 text-action' : 'text-ink-2',
              )}
            />
          </button>

          <button
            type="button"
            data-testid="mapping-col-amount"
            aria-expanded={trayMode === 'amount'}
            onMouseEnter={() => setHoverField('amount')}
            onMouseLeave={() => setHoverField(null)}
            onClick={() => setRequestedField(toggleMappingField(trayMode, 'amount'))}
            className={cn(
              'min-w-0 overflow-hidden text-left flex items-center justify-between gap-1 md:gap-2 px-2 py-1.5 md:px-3 md:py-2 rounded-control border cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              trayMode === 'amount'
                ? 'border-action bg-action-wash'
                : 'border-line bg-surface hover:border-line-strong',
            )}
          >
            <span className="min-w-0 flex-1 flex flex-col gap-0.5">
              <span
                className={cn(
                  'text-[11px] leading-[14px] font-semibold',
                  trayMode === 'amount' ? 'text-action' : 'text-ink-2',
                )}
              >
                {t('colAmountsShort')}
              </span>
              <span className="truncate text-xs md:text-[13px] leading-[17px] font-semibold text-ink">
                {amountColumnSummary}
              </span>
            </span>
            <ChevronDown
              size={14}
              strokeWidth={2}
              aria-hidden="true"
              className={cn(
                'shrink-0 transition-transform duration-150',
                trayMode === 'amount' ? 'rotate-180 text-action' : 'text-ink-2',
              )}
            />
          </button>
        </div>
      ) : null}

      {/* Inline Editor Tray directly above the sample rows (always visible at top on 390px) */}
      {trayMode !== null ? (
        <section
          data-testid="mapping-editor-tray"
          aria-label={t('columnsRailLabel')}
          className="rounded-panel border border-line-strong bg-surface p-3 md:px-4 md:py-3 flex flex-col gap-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                'label',
                trayMode === 'all' ? 'text-pending' : 'text-action',
              )}
            >
              {trayMode === 'date'
                ? t('adjustingDate')
                : trayMode === 'description'
                  ? t('adjustingDescription')
                  : trayMode === 'amount'
                    ? t('adjustingAmounts')
                    : t('reviewColumnsPrompt')}
            </span>

            {trayMode === 'all' ? (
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
            ) : (
              <button
                type="button"
                data-testid="mapping-tray-done"
                onClick={() => setRequestedField('closed')}
                className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                {t('doneAdjusting')}
              </button>
            )}
          </div>

          {trayMode === 'date' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('dateColumn')}</span>
                <SearchSelect
                  id="map-date-col"
                  aria-label={t('dateColumn')}
                  value={columnMap.dateColumn}
                  options={colOptions}
                  onChange={(val) => onChangeMap({ ...columnMap, dateColumn: val })}
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('dateFormat')}</span>
                <Segmented
                  size="sm"
                  aria-label={t('dateFormat')}
                  value={dateFormat}
                  onChange={(val) =>
                    handleSelectDateFormat(val as NonNullable<SpreadsheetColumnMap['dateFormat']>)
                  }
                  options={[
                    { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
                    { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
                    { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
                  ]}
                />
              </div>
            </div>
          ) : null}

          {trayMode === 'description' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('descriptionColumn')}</span>
                <SearchSelect
                  id="map-desc-col"
                  aria-label={t('descriptionColumn')}
                  value={columnMap.descriptionColumn}
                  options={colOptions}
                  onChange={(val) => onChangeMap({ ...columnMap, descriptionColumn: val })}
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('referenceColumn')}</span>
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
            </div>
          ) : null}

          {trayMode === 'amount' ? (
            <div
              className={cn(
                'grid grid-cols-1 gap-3 items-end',
                amountMode === 'split'
                  ? 'md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]'
                  : 'md:grid-cols-2',
              )}
            >
              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('amountMode')}</span>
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

              {amountMode === 'split' ? (
                <>
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="label text-ink-2">{t('debitColumn')}</span>
                    <SearchSelect
                      id="map-debit-col"
                      aria-label={t('debitColumn')}
                      value={columnMap.debitColumn ?? ''}
                      options={colOptions}
                      onChange={(val) => onChangeMap({ ...columnMap, debitColumn: val })}
                    />
                  </div>
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="label text-ink-2">{t('creditColumn')}</span>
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
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="label text-ink-2">{t('amountColumn')}</span>
                  <SearchSelect
                    id="map-amount-col"
                    aria-label={t('amountColumn')}
                    value={columnMap.amountColumn ?? ''}
                    options={colOptions}
                    onChange={(val) => onChangeMap({ ...columnMap, amountColumn: val })}
                  />
                </div>
              )}
            </div>
          ) : null}

          {trayMode === 'all' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('dateColumn')}</span>
                <SearchSelect
                  id="map-date-col"
                  aria-label={t('dateColumn')}
                  value={columnMap.dateColumn}
                  options={colOptions}
                  onChange={(val) => onChangeMap({ ...columnMap, dateColumn: val })}
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('dateFormat')}</span>
                <SearchSelect
                  id="map-date-format"
                  aria-label={t('dateFormat')}
                  value={dateFormat}
                  options={dateFormatOptions}
                  onChange={(val) =>
                    handleSelectDateFormat(val as NonNullable<SpreadsheetColumnMap['dateFormat']>)
                  }
                />
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="label text-ink-2">{t('descriptionColumn')}</span>
                <SearchSelect
                  id="map-desc-col"
                  aria-label={t('descriptionColumn')}
                  value={columnMap.descriptionColumn}
                  options={colOptions}
                  onChange={(val) => onChangeMap({ ...columnMap, descriptionColumn: val })}
                />
              </div>

              {amountMode === 'split' ? (
                <>
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="label text-ink-2">{t('debitColumn')}</span>
                    <SearchSelect
                      id="map-debit-col"
                      aria-label={t('debitColumn')}
                      value={columnMap.debitColumn ?? ''}
                      options={colOptions}
                      onChange={(val) => onChangeMap({ ...columnMap, debitColumn: val })}
                    />
                  </div>
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="label text-ink-2">{t('creditColumn')}</span>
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
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="label text-ink-2">{t('amountColumn')}</span>
                  <SearchSelect
                    id="map-amount-col"
                    aria-label={t('amountColumn')}
                    value={columnMap.amountColumn ?? ''}
                    options={colOptions}
                    onChange={(val) => onChangeMap({ ...columnMap, amountColumn: val })}
                  />
                </div>
              )}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Flat live 5-row ledger directly over --canvas (or honest EmptyState) */}
      {previewRows.length > 0 ? (
        <section
          aria-label={t('sampleRegionLabel', { shown: previewRows.length })}
          className="flex flex-col gap-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="label text-ink-2 tabular-nums">
              {t('sampleCaption', { shown: previewRows.length, total: validCount })}
            </span>
            {spotlightHint ? (
              <span data-testid="mapping-spotlight-hint" className="label text-action">
                {spotlightHint}
              </span>
            ) : null}
          </div>

          <div
            data-testid="mapping-ledger"
            className="border-y border-line divide-y divide-line"
          >
            {previewRows.map((row) => (
              <div
                key={row.index}
                data-testid="statement-mapping-row"
                className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[204px_minmax(0,1fr)_216px] gap-x-2.5 gap-y-0.5 md:gap-2 items-center py-2 md:py-0 md:min-h-11"
              >
                <span
                  data-col="date"
                  data-spotlight={spotlightField === 'date' ? 'true' : 'false'}
                  style={
                    spotlightField === 'date' ? { backgroundColor: spotlightWash } : undefined
                  }
                  className={cn(
                    'col-start-1 row-start-2 md:col-start-1 md:row-start-1 w-fit md:w-auto px-1.5 py-0.5 md:px-2.5 md:py-2 rounded-chip tabular-nums whitespace-nowrap text-xs md:small',
                    spotlightField === 'date'
                      ? 'text-ink font-semibold'
                      : 'text-ink-2',
                  )}
                >
                  {shortDate(row.date, locale)}
                </span>

                <span
                  data-col="description"
                  data-spotlight={spotlightField === 'description' ? 'true' : 'false'}
                  style={
                    spotlightField === 'description'
                      ? { backgroundColor: spotlightWash }
                      : undefined
                  }
                  className="col-start-1 row-start-1 md:col-start-2 md:row-start-1 min-w-0 truncate px-1.5 py-0.5 md:px-2.5 md:py-2 rounded-chip small font-medium text-ink"
                >
                  {row.description}
                </span>

                <span
                  data-col="amount"
                  data-spotlight={spotlightField === 'amount' ? 'true' : 'false'}
                  style={
                    spotlightField === 'amount' ? { backgroundColor: spotlightWash } : undefined
                  }
                  className="col-start-2 row-start-1 md:col-start-3 md:row-start-1 text-right whitespace-nowrap px-1.5 py-0.5 md:px-2.5 md:py-2 rounded-chip"
                >
                  <Money
                    value={row.amount}
                    currency={currency}
                    size="small"
                    tone={row.direction === 'credit' ? 'income' : 'expense'}
                    sign={row.direction === 'credit' ? 'positive' : 'negative'}
                  />
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <div
          data-testid="statement-mapping-empty"
          className="border-y border-line py-2"
        >
          <EmptyState
            icon={<FileSpreadsheet size={22} strokeWidth={2} />}
            title={t('noValidRowsTitle')}
            description={t('noValidRowsBody')}
          />
        </div>
      )}

      {skipped.length > 0 && validCount > 0 ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="mapping-skipped-warning"
              data-count={skipped.length}
              className="small font-medium text-pending"
            >
              {t('skippedWarning', { count: skipped.length })}
            </span>
            <button
              type="button"
              data-testid="mapping-skipped-toggle"
              onClick={() => setShowSkipped((prev) => !prev)}
              className="inline-flex items-center gap-1 small text-ink-2 underline underline-offset-4 decoration-line-strong hover:text-ink cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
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
            <ul
              data-testid="mapping-skipped-list"
              className="flex flex-col gap-1 small text-ink-2 tabular-nums"
            >
              {skipped.slice(0, 10).map((row) => (
                <li key={row.rowNumber} data-testid="mapping-skipped-row">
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

      {compareError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-control border border-debit bg-surface px-3 py-2.5 small text-debit"
        >
          <AlertCircle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{compareError}</span>
        </div>
      ) : null}

      {/* Actions footer: mobile stacks primary CTA right below ledger so it sits above the fold */}
      <div className="border-t border-line pt-3 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
        <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-4 gap-y-1.5">
          <button
            type="button"
            data-testid="mapping-back-btn"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 py-1 small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
            {t('chooseAnotherFile')}
          </button>

          {validCount > 0 ? (
            <span className="small text-ink-2" data-testid="mapping-remember-hint">{t('rememberColumnsHint')}</span>
          ) : null}
        </div>

        <Button
          variant="primary"
          data-testid="mapping-compare-btn"
          disabled={validCount === 0}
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
