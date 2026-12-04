'use client'

import { useRef, useState } from 'react'
import { AlertCircle, Upload } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
import { Button } from '@/components/atoms'

export interface StatementFileStepProps {
  isReading: boolean
  errorMessage: string | null
  onPickFile: (file: File) => void
}

/** Step 1: flat dashed file selector that reads Excel/CSV strictly inside the browser. */
export function StatementFileStep({
  isReading,
  errorMessage,
  onPickFile,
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
        loading={isReading}
        leftIcon={<Upload size={16} strokeWidth={2} />}
        onClick={() => inputRef.current?.click()}
      >
        {isReading ? t('reading') : t('selectFile')}
      </Button>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-control border border-debit bg-surface px-3 py-2.5 small text-debit w-full"
        >
          <AlertCircle size={16} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}
    </div>
  )
}
