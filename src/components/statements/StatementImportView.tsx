'use client'

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { FileSpreadsheet } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import { useAccounts, useCategories, useProfile } from '@/hooks/useCatalogs'
import {
  useAccountStatementImports,
  useStatementApply,
  useStatementPreview,
} from '@/hooks/useStatements'
import {
  loadSavedColumnMap,
  saveColumnMap,
} from '@/features/statements/browser/column-map-storage'
import {
  clearPendingImportFile,
  peekPendingImportFile,
} from '@/features/statements/browser/pending-import-file'
import {
  detectFileFormat,
  readSpreadsheetFile,
  SpreadsheetReadError,
  type ParsedWorkbook,
} from '@/features/statements/browser/read-spreadsheet'
import { PdfReadError, readPdfTextItemsFromFile } from '@/features/statements/browser/read-pdf'
import { readPdfStatement } from '@/features/statements/core/pdf/read-pdf-statement'
import { supportsDirectPdf } from '@/features/statements/core/prepare-view'
import {
  buildApplyDecisions,
  buildInitialLineDecisions,
  type StatementLineDecision,
} from '@/features/statements/core/review-view'
import {
  buildNormalizedStatementFromGrid,
  getHeaderColumns,
  headerSignature,
  suggestColumnMap,
} from '@/features/statements/core/spreadsheet'
import type {
  NormalizedStatement,
  SpreadsheetColumnMap,
  StatementApplyResult,
  StatementCurrency,
  StatementPreview,
} from '@/features/statements/core/types'
import { Skeleton } from '@/components/atoms'
import { EmptyState } from '@/components/molecules'
import { StatementAccountHeader } from './StatementAccountHeader'
import { StatementFileStep } from './StatementFileStep'
import { StatementMappingStep } from './StatementMappingStep'
import { StatementReviewStep } from './StatementReviewStep'
import { StatementConfirmStep } from './StatementConfirmStep'

type ImportStep = 'file' | 'mapping' | 'review' | 'confirm'

function resolveReadErrorMessage(
  err: unknown,
  tErrors: ReturnType<typeof useTranslations<'statements.errors'>>,
): string {
  if (err instanceof PdfReadError) {
    if (err.code === 'password_required') return tErrors('pdfPasswordRequired')
    if (err.code === 'wrong_password') return tErrors('pdfWrongPassword')
    return tErrors('unreadableFile')
  }
  if (err instanceof SpreadsheetReadError) {
    if (err.code === 'pdf_not_supported_yet') return tErrors('pdfNotSupportedYet')
    if (err.code === 'unsupported_format') return tErrors('unsupportedFormat')
    if (err.code === 'empty_file') return tErrors('emptyFile')
    return tErrors('unreadableFile')
  }
  return err instanceof Error ? err.message : tErrors('unreadableFile')
}

export default function StatementImportView() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const t = useTranslations('statements')
  const tErrors = useTranslations('statements.errors')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE
  const consumedStagedFileRef = useRef<File | null>(null)

  const { data: accounts = [], isLoading: isLoadingAccounts } = useAccounts()
  const { data: profile } = useProfile()
  const { data: categories = [] } = useCategories()

  const urlAccountId = searchParams.get('accountId')
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(urlAccountId)

  const activeAccount = useMemo(() => {
    if (accounts.length === 0) return null
    return (
      accounts.find((a) => a.id === selectedAccountId) ??
      accounts.find((a) => a.id === urlAccountId) ??
      accounts.find((a) => a.id === profile?.primary_account_id) ??
      accounts[0]
    )
  }, [accounts, profile?.primary_account_id, selectedAccountId, urlAccountId])

  const { data: importsHistory = [] } = useAccountStatementImports(activeAccount?.id)

  const previewMutation = useStatementPreview()
  const applyMutation = useStatementApply()

  const [step, setStep] = useState<ImportStep>('file')
  const [isReadingFile, setIsReadingFile] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [pendingPdfFile, setPendingPdfFile] = useState<File | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordAttempt, setPasswordAttempt] = useState(0)
  const [compareError, setCompareError] = useState<string | null>(null)
  const [applyError, setApplyError] = useState<string | null>(null)

  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null)
  const [sheetName, setSheetName] = useState<string>('')
  const [columnMap, setColumnMap] = useState<SpreadsheetColumnMap | null>(null)
  const [autoMapped, setAutoMapped] = useState(false)
  const [mappingOpenedFromReview, setMappingOpenedFromReview] = useState(false)
  // A bank PDF gives its statements already read, one per currency: no columns to map.
  const [pdf, setPdf] = useState<{ fileName: string; statements: NormalizedStatement[] } | null>(null)

  const [lastStatement, setLastStatement] = useState<NormalizedStatement | null>(null)
  const [preview, setPreview] = useState<StatementPreview | null>(null)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set())
  const [lineDecisions, setLineDecisions] = useState<Record<number, StatementLineDecision>>({})
  const [categoryOverrides, setCategoryOverrides] = useState<Record<number, string | null>>({})
  const [descriptionOverrides, setDescriptionOverrides] = useState<Record<number, string>>({})
  const [applyResult, setApplyResult] = useState<StatementApplyResult | null>(null)

  const activeSheet = useMemo(() => {
    if (!workbook) return null
    return workbook.sheets.find((s) => s.name === sheetName) ?? workbook.sheets[0] ?? null
  }, [workbook, sheetName])

  const columns = useMemo(() => {
    if (!activeSheet || !columnMap) return []
    return getHeaderColumns(activeSheet.rows, columnMap.headerRow)
  }, [activeSheet, columnMap])

  const activeCurrency: StatementCurrency =
    activeAccount?.currency === 'USD' ? 'USD' : 'DOP'

  const buildResult = useMemo(() => {
    if (!workbook || !activeSheet || !columnMap) return null
    return buildNormalizedStatementFromGrid({
      rows: activeSheet.rows,
      map: columnMap,
      sourceFormat: workbook.sourceFormat,
      currency: activeCurrency,
      accountId: activeAccount?.id ?? null,
    })
  }, [workbook, activeSheet, columnMap, activeCurrency, activeAccount?.id])

  const runPreviewWithStatement = async (
    statement: NormalizedStatement,
    wasAutoMapped: boolean,
  ): Promise<boolean> => {
    setCompareError(null)
    setApplyError(null)
    try {
      const result = await previewMutation.mutateAsync(statement)
      if (result.accountStatus === 'not_found') {
        setCompareError(tErrors('accountNotFound'))
        return false
      }
      const missingIndices = new Set(
        result.lines.filter((l) => l.status === 'missing').map((l) => l.index),
      )
      setLastStatement(statement)
      setPreview(result)
      setSelectedIndices(missingIndices)
      setLineDecisions(buildInitialLineDecisions(result))
      setCategoryOverrides({})
      setDescriptionOverrides({})
      setAutoMapped(wasAutoMapped)
      setStep('review')
      return true
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : tErrors('unreadableFile'))
      return false
    }
  }

  /** Compares the PDF's statement in the account's currency, on that account. */
  const previewPdfStatement = async (
    statements: NormalizedStatement[],
    accountId: string,
    currency: StatementCurrency,
  ): Promise<string | null> => {
    const statement = statements.find((s) => s.currency === currency)
    if (!statement) return tErrors('pdfNoStatementForCurrency', { currency })
    await runPreviewWithStatement({ ...statement, accountId }, false)
    return null
  }

  const handlePickPdf = async (file: File, password?: string) => {
    if (!activeAccount) return

    let items
    try {
      items = await readPdfTextItemsFromFile(file, password ? { password } : undefined)
    } catch (err) {
      if (err instanceof PdfReadError) {
        if (err.code === 'password_required') {
          setPendingPdfFile(file)
          setPasswordError(null)
          setFileError(null)
          return
        }
        if (err.code === 'wrong_password') {
          setPendingPdfFile(file)
          setPasswordError(tErrors('pdfWrongPassword'))
          setPasswordAttempt((prev) => prev + 1)
          setFileError(null)
          return
        }
      }
      throw err
    }

    setPendingPdfFile(null)
    setPasswordError(null)
    const result = readPdfStatement(items)
    if (!result.ok) {
      setFileError(tErrors(result.reason === 'unknown_bank' ? 'pdfUnknownBank' : 'pdfUnreadable'))
      return
    }
    setWorkbook(null)
    setPdf({ fileName: file.name, statements: result.statements })
    const error = await previewPdfStatement(result.statements, activeAccount.id, activeCurrency)
    if (error) setFileError(error)
  }

  const handleSubmitPdfPassword = async (password: string) => {
    if (!pendingPdfFile) return
    setIsReadingFile(true)
    setFileError(null)
    setCompareError(null)
    setApplyError(null)
    try {
      await handlePickPdf(pendingPdfFile, password)
    } catch (err) {
      setPendingPdfFile(null)
      setPasswordError(null)
      setFileError(resolveReadErrorMessage(err, tErrors))
    } finally {
      setIsReadingFile(false)
    }
  }

  const handleCancelPdfPassword = () => {
    setPendingPdfFile(null)
    setPasswordError(null)
    setFileError(null)
  }

  const handlePickFile = async (file: File) => {
    setIsReadingFile(true)
    setFileError(null)
    setPasswordError(null)
    setCompareError(null)
    setApplyError(null)
    setMappingOpenedFromReview(false)

    try {
      if (detectFileFormat(file.name) === 'pdf') {
        await handlePickPdf(file)
        return
      }
      setPendingPdfFile(null)
      setPdf(null)
      const parsed = await readSpreadsheetFile(file)
      const firstSheet = parsed.sheets[0]
      const suggested = suggestColumnMap(firstSheet.rows)
      const headers = getHeaderColumns(firstSheet.rows, suggested.headerRow)
      const signature = headerSignature(headers)
      const savedMap = loadSavedColumnMap(signature)

      // Apply remembered map only when every mapped column is present in this sheet.
      const savedMatches =
        savedMap &&
        headers.includes(savedMap.dateColumn) &&
        headers.includes(savedMap.descriptionColumn) &&
        (!savedMap.amountColumn || headers.includes(savedMap.amountColumn)) &&
        (!savedMap.debitColumn || headers.includes(savedMap.debitColumn)) &&
        (!savedMap.creditColumn || headers.includes(savedMap.creditColumn))

      const activeMap = savedMatches ? savedMap : suggested
      setWorkbook(parsed)
      setSheetName(firstSheet.name)
      setColumnMap(activeMap)

      if (savedMatches && activeAccount) {
        const built = buildNormalizedStatementFromGrid({
          rows: firstSheet.rows,
          map: activeMap,
          sourceFormat: parsed.sourceFormat,
          currency: activeCurrency,
          accountId: activeAccount.id,
        })
        if (built.statement) {
          const ok = await runPreviewWithStatement(built.statement, true)
          if (ok) return
        }
      }

      setAutoMapped(false)
      setStep('mapping')
    } catch (err) {
      setFileError(resolveReadErrorMessage(err, tErrors))
    } finally {
      setIsReadingFile(false)
    }
  }

  const onStagedFileReady = useEffectEvent((file: File) => {
    void handlePickFile(file)
  })

  useEffect(() => {
    if (!activeAccount) return
    const staged = peekPendingImportFile(activeAccount.id)
    if (!staged || consumedStagedFileRef.current === staged.file) return
    consumedStagedFileRef.current = staged.file
    clearPendingImportFile()
    queueMicrotask(() => {
      onStagedFileReady(staged.file)
    })
  }, [activeAccount])

  const handleSelectSheet = (nextSheetName: string) => {
    if (!workbook) return
    const sheet = workbook.sheets.find((s) => s.name === nextSheetName)
    if (!sheet) return
    setSheetName(nextSheetName)
    setColumnMap(suggestColumnMap(sheet.rows))
    setCompareError(null)
  }

  const handleCompare = async () => {
    if (!buildResult?.statement || !activeSheet || !columnMap) return
    const headers = getHeaderColumns(activeSheet.rows, columnMap.headerRow)
    const signature = headerSignature(headers)
    saveColumnMap(signature, columnMap)
    await runPreviewWithStatement(buildResult.statement, false)
  }

  const handleSwitchAccount = async (nextAccountId: string) => {
    setSelectedAccountId(nextAccountId)
    setMappingOpenedFromReview(false)
    setCompareError(null)
    setApplyError(null)
    const nextAcc = accounts.find((a) => a.id === nextAccountId)
    if (nextAcc && step === 'review' && pdf) {
      const error = await previewPdfStatement(pdf.statements, nextAcc.id, nextAcc.currency === 'USD' ? 'USD' : 'DOP')
      if (error) setCompareError(error)
      return
    }
    if (!nextAcc || step !== 'review' || !workbook || !activeSheet || !columnMap) {
      return
    }
    const nextCurrency: StatementCurrency = nextAcc.currency === 'USD' ? 'USD' : 'DOP'
    const rebuilt = buildNormalizedStatementFromGrid({
      rows: activeSheet.rows,
      map: columnMap,
      sourceFormat: workbook.sourceFormat,
      currency: nextCurrency,
      accountId: nextAcc.id,
    })
    if (rebuilt.statement) {
      const ok = await runPreviewWithStatement(rebuilt.statement, autoMapped)
      if (!ok) {
        setStep('mapping')
      }
    }
  }

  const handleApply = async () => {
    if (!lastStatement || !preview || !activeAccount) return
    setApplyError(null)
    const missingLines = preview.lines.filter((l) => l.status === 'missing')
    const decisions = buildApplyDecisions({
      accountId: activeAccount.id,
      missingLines,
      selectedIndices,
      lineDecisions,
      categoryOverrides,
      descriptionOverrides,
    })

    try {
      const result = await applyMutation.mutateAsync({
        statement: lastStatement,
        decisions,
      })
      setApplyResult(result)
      setStep('confirm')
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : tErrors('unreadableFile'))
    }
  }

  const handleResetFlow = () => {
    setStep('file')
    setWorkbook(null)
    setPdf(null)
    setPendingPdfFile(null)
    setPasswordError(null)
    setColumnMap(null)
    setMappingOpenedFromReview(false)
    setPreview(null)
    setLineDecisions({})
    setLastStatement(null)
    setApplyResult(null)
    setFileError(null)
    setCompareError(null)
    setApplyError(null)
  }

  if (isLoadingAccounts) {
    return (
      <div className="flex flex-col gap-4 max-w-4xl">
        <Skeleton variant="line" className="w-44" />
        <Skeleton variant="tile" className="h-24 w-full" />
        <Skeleton variant="tile" className="h-44 w-full" />
      </div>
    )
  }

  if (!activeAccount) {
    return (
      <div className="max-w-4xl rounded-panel border border-line bg-surface">
        <EmptyState
          icon={<FileSpreadsheet size={24} strokeWidth={2} />}
          title={t('noAccountsTitle')}
          description={t('noAccountsBody')}
          action={
            <button
              type="button"
              onClick={() => router.push('/accounts')}
              className="small font-medium text-action hover:underline underline-offset-4 cursor-pointer"
            >
              {t('createAccount')}
            </button>
          }
        />
      </div>
    )
  }

  const periodLabel =
    step === 'review' && lastStatement
      ? `${shortDate(lastStatement.periodStart, locale)} – ${shortDate(lastStatement.periodEnd, locale)}`
      : null

  const supportsPdf = supportsDirectPdf(
    activeAccount.institution?.bank_code,
    activeAccount.institution?.name,
  )

  return (
    <div className="flex flex-col gap-5 max-w-5xl">
      {step !== 'confirm' ? (
        <StatementAccountHeader
          accounts={accounts}
          activeAccount={activeAccount}
          periodLabel={periodLabel}
          disabled={previewMutation.isPending || applyMutation.isPending}
          onSelectAccount={(nextId) => void handleSwitchAccount(nextId)}
        />
      ) : null}

      {step === 'file' ? (
        <StatementFileStep
          accountName={activeAccount.name}
          supportsPdf={supportsPdf}
          importsHistory={importsHistory}
          isReading={isReadingFile}
          errorMessage={fileError ?? compareError}
          pendingPdfFile={pendingPdfFile}
          passwordError={passwordError}
          passwordAttempt={passwordAttempt}
          onPickFile={(file) => void handlePickFile(file)}
          onSubmitPassword={(password) => void handleSubmitPdfPassword(password)}
          onCancelPassword={handleCancelPdfPassword}
        />
      ) : null}

      {step === 'mapping' && workbook && activeSheet && columnMap && buildResult ? (
        <StatementMappingStep
          fileName={workbook.fileName}
          currency={activeCurrency}
          sheetNames={workbook.sheets.map((s) => s.name)}
          activeSheetName={activeSheet.name}
          onSelectSheet={handleSelectSheet}
          columns={columns}
          columnMap={columnMap}
          onChangeMap={(next) => {
            setColumnMap(next)
            setCompareError(null)
          }}
          buildResult={buildResult}
          isComparing={previewMutation.isPending}
          compareError={compareError}
          openedFromReview={mappingOpenedFromReview}
          accountColor={
            activeAccount.color || activeAccount.institution?.brand_color_primary || null
          }
          onBack={handleResetFlow}
          onCompare={() => void handleCompare()}
        />
      ) : null}

      {step === 'review' && preview && (workbook || pdf) && lastStatement ? (
        <StatementReviewStep
          fileName={workbook?.fileName ?? pdf?.fileName ?? ''}
          periodStart={lastStatement.periodStart}
          periodEnd={lastStatement.periodEnd}
          currency={activeCurrency}
          accounts={accounts}
          activeAccountId={activeAccount.id}
          preview={preview}
          warnings={lastStatement.warnings}
          autoMapped={autoMapped}
          categories={categories}
          selectedIndices={selectedIndices}
          lineDecisions={lineDecisions}
          categoryOverrides={categoryOverrides}
          descriptionOverrides={descriptionOverrides}
          onToggleIndex={(idx) =>
            setSelectedIndices((prev) => {
              const next = new Set(prev)
              if (next.has(idx)) next.delete(idx)
              else next.add(idx)
              return next
            })
          }
          onToggleBatch={(indices, selected) =>
            setSelectedIndices((prev) => {
              const next = new Set(prev)
              for (const idx of indices) {
                if (selected) next.add(idx)
                else next.delete(idx)
              }
              return next
            })
          }
          onChangeLineDecision={(idx, decision) =>
            setLineDecisions((prev) => {
              const next = { ...prev }
              if (decision) next[idx] = decision
              else delete next[idx]
              return next
            })
          }
          onChangeCategory={(idx, catId) =>
            setCategoryOverrides((prev) => ({ ...prev, [idx]: catId }))
          }
          onChangeDescription={(idx, desc) =>
            setDescriptionOverrides((prev) => ({ ...prev, [idx]: desc }))
          }
          onAdjustColumns={() => {
            setCompareError(null)
            setMappingOpenedFromReview(true)
            setStep('mapping')
          }}
          onChangeFile={handleResetFlow}
          onApply={() => void handleApply()}
          isApplying={applyMutation.isPending}
          applyError={applyError}
        />
      ) : null}

      {step === 'confirm' && applyResult ? (
        <StatementConfirmStep
          account={activeAccount}
          currency={activeCurrency}
          result={applyResult}
          periodStart={lastStatement?.periodStart ?? null}
          periodEnd={lastStatement?.periodEnd ?? null}
          closingBalance={lastStatement?.closingBalance ?? null}
          matchedCount={preview?.summary.matchedCount ?? 0}
          coveredCount={preview?.summary.coveredCount ?? 0}
          onImportAnother={handleResetFlow}
        />
      ) : null}
    </div>
  )
}
