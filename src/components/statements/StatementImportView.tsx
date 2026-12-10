'use client'

import { startTransition, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { FileSpreadsheet } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import { useAccounts, useCategories, useInstitutions, useProfile } from '@/hooks/useCatalogs'
import { useMediaQuery } from '@/hooks/useMediaQuery'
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
  offerRememberDigits,
  paperCardOf,
  pdfAccountOutcome,
  statementForFocus,
  type PaperCard,
} from '@/features/statements/core/pdf-account-view'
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
import { Button, Skeleton } from '@/components/atoms'
import { EmptyState } from '@/components/molecules'
import { StatementAccountHeader, type StatementAccountHeaderActions } from './StatementAccountHeader'
import { StatementCardPanel } from './StatementCardPanel'
import { StatementFileStep } from './StatementFileStep'
import { StatementMappingStep } from './StatementMappingStep'
import { StatementReviewStep } from './StatementReviewStep'
import { StatementConfirmStep } from './StatementConfirmStep'

type ImportStep = 'file' | 'mapping' | 'review' | 'confirm'

/**
 * The door (phase D, component 1): what the card panel shows between choosing a file and the
 * review. paper: the card as the PDF says it, when it is not the account in focus.
 */
type Door =
  | { phase: 'reading' | 'comparing'; fileName: string; paper: PaperCard | null }
  | { phase: 'unborn'; fileName: string; paper: PaperCard }
  | { phase: 'failed'; fileName: string; paper: PaperCard | null }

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
  const { data: institutions = [] } = useInstitutions()
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const headerActions = useRef<StatementAccountHeaderActions>(null)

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

  const [door, setDoor] = useState<Door | null>(null)
  // «Este estado es de tu BHD Ahorro, terminada en 4108»: the PDF moved the screen to it.
  const [switchedNote, setSwitchedNote] = useState<{ name: string; last4: string | null } | null>(null)
  // The account was chosen by hand and the paper carries other digits: offer to remember them.
  const [manualDigits, setManualDigits] = useState<string | null>(null)
  const [rememberDigits, setRememberDigits] = useState(true)
  // The header mark takes the panel's card when the review comes in (one object, one flight).
  const [shareMark, setShareMark] = useState(false)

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

  /**
   * pdf: a PDF compared without an account (the PDF decides): its paper card, for "not in YBank"
   * and for the failed state.
   */
  const runPreviewWithStatement = async (
    statement: NormalizedStatement,
    wasAutoMapped: boolean,
    pdfDoor?: { fileName: string; paper: PaperCard | null },
  ): Promise<boolean> => {
    setCompareError(null)
    setApplyError(null)
    try {
      const result = await previewMutation.mutateAsync(statement)
      if (result.accountStatus === 'not_found') {
        if (pdfDoor?.paper) {
          setDoor({ phase: 'unborn', fileName: pdfDoor.fileName, paper: pdfDoor.paper })
          return false
        }
        setDoor(null)
        setCompareError(tErrors('accountNotFound'))
        return false
      }
      if (pdfDoor && activeAccount) {
        const outcome = pdfAccountOutcome(result, activeAccount.id)
        if (outcome.kind === 'switched') {
          setSelectedAccountId(outcome.accountId)
          const resolved = accounts.find((a) => a.id === outcome.accountId)
          setSwitchedNote({
            name: resolved?.name ?? result.account?.name ?? '',
            last4: result.account?.last4 ?? resolved?.last_4_digits ?? null,
          })
        } else {
          setSwitchedNote(null)
        }
      }
      const missingIndices = new Set(
        result.lines.filter((l) => l.status === 'missing').map((l) => l.index),
      )
      const toReview = () => {
        setLastStatement(statement)
        setPreview(result)
        setSelectedIndices(missingIndices)
        setLineDecisions(buildInitialLineDecisions(result))
        setCategoryOverrides({})
        setDescriptionOverrides({})
        setAutoMapped(wasAutoMapped)
        setStep('review')
        setDoor(null)
        setShareMark(true)
      }
      // The card settles into the header mark as one object (React view transition: it animates
      // only when the panel's named card leaves and the mark's enters); with reduced motion the
      // card is simply there.
      if (!reduceMotion) startTransition(toReview)
      else toReview()
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : tErrors('unreadableFile')
      if (pdfDoor) {
        // The liquid goes, the card stays still, never half full; the file stays chosen.
        setDoor({ phase: 'failed', fileName: pdfDoor.fileName, paper: pdfDoor.paper })
        return false
      }
      setDoor(null)
      setCompareError(message)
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
        // The key comes first; the card comes back once the PDF opens.
        if (err.code === 'password_required') {
          setDoor(null)
          setPendingPdfFile(file)
          setPasswordError(null)
          setFileError(null)
          return
        }
        if (err.code === 'wrong_password') {
          setDoor(null)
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
      // A bank without a reader: no card is invented.
      setDoor(null)
      setFileError(tErrors(result.reason === 'unknown_bank' ? 'pdfUnknownBank' : 'pdfUnreadable'))
      return
    }
    setWorkbook(null)
    setPdf({ fileName: file.name, statements: result.statements })
    await comparePdf(result.statements, file.name)
  }

  /**
   * The PDF decides the account (owner, 2026-12-09, option A): compared without one, Postgres finds
   * it by its digits. While it compares, the card is the focus's if the paper is the same account,
   * else the paper's.
   */
  const comparePdf = async (statements: NormalizedStatement[], fileName: string) => {
    if (!activeAccount) return
    const statement = statementForFocus(statements, activeCurrency)
    const paper = paperCardOf(statement, institutions)
    const isFocus =
      activeAccount.institution?.bank_code === statement.bankId && activeAccount.last_4_digits === statement.last4
    setDoor({ phase: 'comparing', fileName, paper: isFocus ? null : paper })
    await runPreviewWithStatement(statement, false, { fileName, paper })
  }

  const handleSubmitPdfPassword = async (password: string) => {
    if (!pendingPdfFile) return
    setIsReadingFile(true)
    setFileError(null)
    setCompareError(null)
    setApplyError(null)
    // The key form stays (with what was typed) until the PDF opens; then the card compares.
    try {
      await handlePickPdf(pendingPdfFile, password)
    } catch (err) {
      setDoor(null)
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
    setSwitchedNote(null)
    setManualDigits(null)
    // The card of the account in focus goes with the file from the start (owner, 2026-12-09).
    setDoor({ phase: 'reading', fileName: file.name, paper: null })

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
      setDoor(null)
      setStep('mapping')
    } catch (err) {
      setDoor(null)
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
    // A PDF's account chosen by hand («Es de una cuenta que ya tengo», or another in the review):
    // compared against that account, and if the paper carries other digits (a new plastic),
    // offer to remember them, already ticked.
    if (nextAcc && pdf && (step === 'review' || door?.phase === 'unborn')) {
      const paperLast4 = pdf.statements[0]?.last4 ?? null
      setSwitchedNote(null)
      setManualDigits(offerRememberDigits(paperLast4, nextAcc) ? paperLast4 : null)
      setRememberDigits(true)
      if (door) setDoor({ phase: 'comparing', fileName: door.fileName, paper: null })
      const error = await previewPdfStatement(pdf.statements, nextAcc.id, nextAcc.currency === 'USD' ? 'USD' : 'DOP')
      if (error) {
        setDoor(null)
        setCompareError(error)
      }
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
    if (manualDigits && rememberDigits) decisions.rememberDigits = true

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
    setDoor(null)
    setSwitchedNote(null)
    setManualDigits(null)
    setShareMark(false)
  }

  const retryCompare = async () => {
    if (pdf) await comparePdf(pdf.statements, pdf.fileName)
  }

  if (isLoadingAccounts) {
    return (
      <div className="flex flex-col gap-4 max-w-5xl">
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
          busy={door?.phase === 'reading' || door?.phase === 'comparing'}
          paper={door?.phase === 'unborn' ? door.paper : null}
          markShared={shareMark}
          actionsRef={headerActions}
          onSelectAccount={(nextId) => void handleSwitchAccount(nextId)}
        />
      ) : null}

      {step === 'file' && door ? (
        <StatementCardPanel
          card={
            door.phase === 'unborn'
              ? { kind: 'unborn', paper: door.paper }
              : door.paper
                ? { kind: 'paper', paper: door.paper }
                : { kind: 'account', account: activeAccount }
          }
          state={door.phase}
          busy={door.phase === 'reading' || door.phase === 'comparing'}
          delayed={door.phase === 'reading' || door.phase === 'comparing'}
          shared={door.phase !== 'unborn'}
          fileName={door.fileName}
          title={
            door.phase === 'reading'
              ? t('door.reading')
              : door.phase === 'comparing'
                ? t('door.comparing')
                : door.phase === 'unborn'
                  ? t('door.unbornTitle')
                  : t('door.failedTitle')
          }
          body={
            door.phase === 'unborn' ? (
              <>
                <p className="small text-ink-2">
                  {t('door.unbornBody', {
                    type: door.paper.accountType,
                    bank: door.paper.bankName,
                    currency: door.paper.currency,
                    last4: door.paper.last4 ?? '····',
                  })}
                </p>
                <p className="small text-ink-2" data-testid="statement-create-in-accounts">
                  {t('door.createInAccounts')}{' '}
                  <Link href="/accounts" className="text-ink-2 underline underline-offset-2 decoration-line-strong hover:text-ink">
                    {t('door.goToAccounts')}
                  </Link>
                </p>
              </>
            ) : door.phase === 'failed' ? (
              <p className="small text-ink-2">{t('door.failedBody')}</p>
            ) : null
          }
          actions={
            door.phase === 'unborn' ? (
              <button
                type="button"
                data-testid="statement-other-account"
                onClick={() => headerActions.current?.openSwitcher()}
                className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
              >
                {t('door.mine')}
              </button>
            ) : door.phase === 'failed' ? (
              <Button data-testid="statement-retry-compare" onClick={() => void retryCompare()}>
                {t('door.retry')}
              </Button>
            ) : null
          }
        />
      ) : null}

      {step === 'review' && (switchedNote || manualDigits) ? (
        <div className="flex flex-col gap-2 -mt-1">
          {switchedNote ? (
            <p role="status" data-testid="statement-account-switched" className="small text-ink-2">
              {switchedNote.last4
                ? t('door.switched', { name: switchedNote.name, last4: switchedNote.last4 })
                : t('door.switchedNoDigits', { name: switchedNote.name })}
            </p>
          ) : null}
          {manualDigits ? (
            <label data-testid="statement-remember-digits" className="flex items-center gap-2.5 small text-ink cursor-pointer self-start">
              <input
                type="checkbox"
                checked={rememberDigits}
                onChange={(e) => setRememberDigits(e.target.checked)}
                className="h-4.5 w-4.5 accent-action cursor-pointer"
              />
              {t('door.remember', { last4: manualDigits, name: activeAccount.name })}
            </label>
          ) : null}
        </div>
      ) : null}

      {step === 'file' && !door ? (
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
