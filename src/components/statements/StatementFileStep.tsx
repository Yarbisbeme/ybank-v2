'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Eye, EyeOff, Lock, Upload } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/shared/i18n/locales'
import { shortDate } from '@/shared/i18n/format'
import type { StatementImportSummary } from '@/hooks/useStatements'
import { formatSourceLabel } from '@/features/statements/core/prepare-view'
import { Button, Skeleton } from '@/components/atoms'

export interface StatementFileStepProps {
  accountName: string
  supportsPdf: boolean
  importsHistory: StatementImportSummary[]
  isReading: boolean
  errorMessage: string | null
  pendingPdfFile?: File | null
  passwordError?: string | null
  passwordAttempt?: number
  onPickFile: (file: File) => void
  onSubmitPassword?: (password: string) => void
  onCancelPassword?: () => void
  /**
   * A statement by email (phase F): the person did not choose the file, and until it is read there
   * is no account whose past cuts to list.
   */
  fromEmail?: boolean
}

interface PasswordUnlockFormProps {
  file: File
  isReading: boolean
  passwordError: string | null
  passwordAttempt: number
  onSubmitPassword?: (password: string) => void
  onCancelPassword?: () => void
}

function PasswordUnlockForm({
  file,
  isReading,
  passwordError,
  passwordAttempt,
  onSubmitPassword,
  onCancelPassword,
}: PasswordUnlockFormProps) {
  const tp = useTranslations('statements.password')
  const inputRef = useRef<HTMLInputElement>(null)
  // Stays in component state only while unlocking; never persisted or logged.
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  useEffect(() => {
    if (!isReading) {
      inputRef.current?.focus()
    }
  }, [isReading, passwordAttempt])

  return (
    <form
      data-testid="statement-password-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (isReading) return
        if (password.length === 0) {
          inputRef.current?.focus()
          return
        }
        onSubmitPassword?.(password)
      }}
      className="rounded-panel border border-line-strong bg-surface p-5 sm:p-6 flex flex-col gap-4.5"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line pb-3.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <Lock
            size={17}
            strokeWidth={2}
            className="shrink-0 mt-0.5 text-ink-2"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p
              data-testid="statement-password-filename"
              className="body-strong text-ink break-words"
            >
              {file.name}
            </p>
            <p className="small text-ink-2">{tp('protectedHint')}</p>
          </div>
        </div>

        {onCancelPassword ? (
        <button
          type="button"
          data-testid="statement-password-change-file"
          disabled={isReading}
          onClick={onCancelPassword}
          className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current whitespace-nowrap shrink-0 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 disabled:opacity-50"
        >
          {tp('changeFile')}
        </button>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5 max-w-sm">
        <label htmlFor="statement-pdf-password" className="small font-semibold text-ink">
          {tp('label')}
        </label>

        <div className="relative flex items-center">
          <input
            ref={inputRef}
            id="statement-pdf-password"
            data-testid="statement-password-input"
            type={showPassword ? 'text' : 'password'}
            value={password}
            disabled={isReading}
            autoComplete="off"
            spellCheck={false}
            placeholder={tp('placeholder')}
            aria-invalid={Boolean(passwordError)}
            aria-describedby={passwordError ? 'statement-password-error-msg' : undefined}
            onChange={(e) => setPassword(e.target.value)}
            className={cn(
              'h-11 w-full rounded-control border bg-surface pl-3 pr-11 body text-ink placeholder:text-ink-2/70 focus:outline-none focus:ring-2 transition-colors duration-150 disabled:opacity-50',
              passwordError
                ? 'border-debit focus:border-debit focus:ring-debit/20'
                : 'border-line-strong focus:border-action focus:ring-action/20',
            )}
          />
          <button
            type="button"
            data-testid="statement-password-toggle"
            aria-label={showPassword ? tp('hidePassword') : tp('showPassword')}
            disabled={isReading}
            onClick={() => setShowPassword((prev) => !prev)}
            className="absolute right-1 flex h-9 w-9 items-center justify-center rounded-control text-ink-2 hover:bg-surface-sunk hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
          >
            {showPassword ? (
              <EyeOff size={17} strokeWidth={2} aria-hidden="true" />
            ) : (
              <Eye size={17} strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        </div>

        {passwordError ? (
          <p
            id="statement-password-error-msg"
            data-testid="statement-password-error"
            role="alert"
            className="small text-debit mt-0.5"
          >
            {passwordError}
          </p>
        ) : null}

        <p data-testid="statement-password-privacy" className="small text-ink-2">
          {tp('privacyNote')}
        </p>
      </div>

      <div>
        <Button
          type="submit"
          variant="primary"
          data-testid="statement-password-submit"
          loading={isReading}
          loadingLabel={tp('opening')}
          disabled={isReading}
          className="w-full sm:w-auto"
        >
          {tp('openButton')}
        </Button>
      </div>
    </form>
  )
}

function StatementReadingSkeleton() {
  return (
    <div
      data-testid="statement-reading-skeleton"
      aria-busy="true"
      className="flex flex-col gap-4 max-w-3xl"
    >
      <div className="flex items-center justify-between gap-3">
        <Skeleton variant="line" className="w-56" />
        <Skeleton variant="line" className="w-24" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-y border-line py-3.5">
        <Skeleton variant="tile" className="h-12 w-full" />
        <Skeleton variant="tile" className="h-12 w-full" />
        <Skeleton variant="tile" className="h-12 w-full" />
      </div>
      <div className="flex flex-col gap-2.5">
        <Skeleton variant="tile" className="h-11 w-full" />
        <Skeleton variant="tile" className="h-11 w-full" />
        <Skeleton variant="tile" className="h-11 w-full" />
      </div>
    </div>
  )
}

function PriorImportsList({
  accountName,
  importsHistory,
}: {
  accountName: string
  importsHistory: StatementImportSummary[]
}) {
  const ts = useTranslations('statements')
  const rawLocale = useLocale()
  const locale: Locale = isLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE

  return (
    <aside
      data-testid="statement-history"
      aria-label={ts('historyTitle')}
      className="flex flex-col gap-2.5"
    >
      <h2 className="title-s text-ink">{ts('historyTitle')}</h2>
      {importsHistory.length === 0 ? (
        <p data-testid="statement-history-empty" className="small text-ink-2">
          {ts('historyEmpty', { account: accountName })}
        </p>
      ) : (
        <ul className="border-t border-line flex flex-col">
          {importsHistory.map((item) => (
            <li
              key={item.id}
              data-testid="statement-history-row"
              className="flex items-baseline justify-between gap-3 py-3 border-b border-line"
            >
              <div className="min-w-0">
                <p className="body-strong text-ink truncate">
                  {shortDate(item.period_start, locale)} – {shortDate(item.period_end, locale)}
                </p>
                <p className="small text-ink-2">
                  {formatSourceLabel(item.source_format)}
                </p>
              </div>
              <span className="small text-ink-2 tabular-nums shrink-0">
                {ts('historyAdded', { count: item.lines_added })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}

/**
 * Step 1 (Prepare / Fallback): contextual dropzone (dashed per drag-and-drop standard)
 * or inline password envelope paired with flat recent-imports history.
 */
export function StatementFileStep({
  accountName,
  supportsPdf,
  importsHistory,
  isReading,
  errorMessage,
  pendingPdfFile = null,
  passwordError = null,
  passwordAttempt = 0,
  onPickFile,
  onSubmitPassword,
  onCancelPassword,
  fromEmail = false,
}: StatementFileStepProps) {
  const t = useTranslations('statements.steps')
  const inputRef = useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = useState(false)

  const handleFileList = (files: FileList | null) => {
    const file = files?.[0]
    if (file) {
      onPickFile(file)
    }
  }

  if (isReading && !pendingPdfFile) {
    return <StatementReadingSkeleton />
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
      <div className="lg:col-span-7">
        {pendingPdfFile ? (
          <PasswordUnlockForm
            key={`${pendingPdfFile.name}:${pendingPdfFile.size}:${pendingPdfFile.lastModified}`}
            file={pendingPdfFile}
            isReading={isReading}
            passwordError={passwordError}
            passwordAttempt={passwordAttempt}
            onSubmitPassword={onSubmitPassword}
            onCancelPassword={fromEmail ? undefined : onCancelPassword}
          />
        ) : (
          <div
            data-testid="statement-dropzone"
            data-format={supportsPdf ? 'pdf' : 'spreadsheet'}
            onDragOver={(e) => {
              e.preventDefault()
              setIsDragging(true)
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setIsDragging(false)
              handleFileList(e.dataTransfer.files)
            }}
            className={cn(
              'rounded-panel border border-dashed p-6 sm:p-7 flex flex-col items-start gap-4 transition-colors duration-150',
              isDragging
                ? 'border-action bg-action-wash/40'
                : 'border-line-strong bg-surface hover:border-action',
            )}
          >
            <div>
              <p className="label text-ink-2">
                {supportsPdf
                  ? t('formatEyebrowPdf')
                  : t('formatEyebrowSpreadsheet')}
              </p>
              <h2 className="title text-ink mt-1">
                {supportsPdf
                  ? t('choosePdfTitle')
                  : t('chooseSpreadsheetTitle')}
              </h2>
              <p data-testid="statement-dropzone-note" className="small text-ink-2 mt-1.5">
                {supportsPdf
                  ? t('choosePdfBody')
                  : t('chooseSpreadsheetBody')}
              </p>
            </div>

            <input
              ref={inputRef}
              data-testid="statement-file-input"
              type="file"
              accept=".xlsx,.xls,.csv,.pdf"
              aria-label={t('selectFile')}
              className="sr-only"
              onChange={(e) => {
                handleFileList(e.target.files)
                e.currentTarget.value = ''
              }}
            />

            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <Button
                variant="primary"
                data-testid="statement-select-file-btn"
                leftIcon={<Upload size={16} strokeWidth={2} />}
                onClick={() => inputRef.current?.click()}
                className="w-full sm:w-auto"
              >
                {errorMessage ? t('chooseAnotherFile') : t('selectFileShort')}
              </Button>
              <span data-testid="statement-drag-hint" className="hidden sm:inline small text-ink-2">
                {t('dragHereHint')}
              </span>
            </div>

            {errorMessage ? (
              <div
                role="alert"
                data-testid="statement-file-error"
                className="flex items-start gap-2.5 rounded-control border border-debit bg-surface px-3 py-2.5 small text-debit w-full"
              >
                <AlertCircle
                  size={16}
                  strokeWidth={2}
                  className="shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {fromEmail ? null : (
        <div className="lg:col-span-5">
          <PriorImportsList
            accountName={accountName}
            importsHistory={importsHistory}
          />
        </div>
      )}
    </div>
  )
}
