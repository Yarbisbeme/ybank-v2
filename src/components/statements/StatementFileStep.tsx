'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Eye, EyeOff, Lock, Upload } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { Button } from '@/components/atoms'

export interface StatementFileStepProps {
  isReading: boolean
  errorMessage: string | null
  pendingPdfFile?: File | null
  passwordError?: string | null
  passwordAttempt?: number
  onPickFile: (file: File) => void
  onSubmitPassword?: (password: string) => void
  onCancelPassword?: () => void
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
      className="rounded-panel border border-line-strong bg-surface p-5 sm:p-7 flex flex-col gap-4.5"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line pb-3.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <Lock size={17} strokeWidth={2} className="shrink-0 mt-0.5 text-ink-2" aria-hidden="true" />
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

        <button
          type="button"
          data-testid="statement-password-change-file"
          disabled={isReading}
          onClick={onCancelPassword}
          className="small font-medium text-ink-2 hover:text-ink underline underline-offset-4 decoration-line-strong hover:decoration-current whitespace-nowrap shrink-0 cursor-pointer rounded-chip focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2 disabled:opacity-50"
        >
          {tp('changeFile')}
        </button>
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

/** Step 1: flat dashed file selector that opens into an inline password envelope when a PDF requires a password. */
export function StatementFileStep({
  isReading,
  errorMessage,
  pendingPdfFile = null,
  passwordError = null,
  passwordAttempt = 0,
  onPickFile,
  onSubmitPassword,
  onCancelPassword,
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

  if (pendingPdfFile) {
    return (
      <PasswordUnlockForm
        key={`${pendingPdfFile.name}:${pendingPdfFile.size}:${pendingPdfFile.lastModified}`}
        file={pendingPdfFile}
        isReading={isReading}
        passwordError={passwordError}
        passwordAttempt={passwordAttempt}
        onSubmitPassword={onSubmitPassword}
        onCancelPassword={onCancelPassword}
      />
    )
  }

  return (
    <div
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
        'rounded-panel border border-dashed bg-surface p-6 sm:p-7 flex flex-col items-start gap-3.5 transition-colors duration-150',
        isDragging ? 'border-action' : 'border-line-strong hover:border-action',
      )}
    >
      <div>
        <h2 className="title text-ink">{t('chooseFileTitle')}</h2>
        <p className="small text-ink-2 mt-1">{t('chooseFileBody')}</p>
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

      <Button
        variant="primary"
        data-testid="statement-select-file-btn"
        loading={isReading}
        loadingLabel={t('reading')}
        leftIcon={<Upload size={16} strokeWidth={2} />}
        onClick={() => inputRef.current?.click()}
        className="w-full sm:w-auto"
      >
        {t('selectFile')}
      </Button>

      {errorMessage ? (
        <div
          role="alert"
          data-testid="statement-file-error"
          className="flex items-start gap-2.5 rounded-control border border-debit bg-surface px-3 py-2.5 small text-debit w-full"
        >
          <AlertCircle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}
    </div>
  )
}
