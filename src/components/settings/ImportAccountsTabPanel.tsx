'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Download, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { Locale } from '@/shared/i18n/locales';
import { isKnownDbErrorKey } from '@/shared/i18n/error-lookup';
import { useInstitutions } from '@/hooks/useCatalogs';
import {
  ImportAccountsRpcError,
  useCommitAccountsImport,
  useValidateAccountsImport,
} from '@/hooks/useImportAccounts';
import {
  formatPreviewMoney,
  normalizeLookupKey,
  stripYbankPrefix,
} from '@/features/account-import/core/parse-rows';
import {
  AccountImportParseError,
  IMPORT_ACCOUNT_FIELDS,
  type ImportAccountError,
  type ImportAccountField,
  type ImportAccountRowInput,
} from '@/features/account-import/core/types';
import {
  downloadAccountsTemplate,
  extractTemplateBankNames,
} from '@/features/account-import/browser/build-template';
import { readAccountsImportFile } from '@/features/account-import/browser/read-accounts-file';
import { cn } from '@/lib/utils';
import { AchievementBadge, Button, YMark } from '@/components/atoms';
import { Segmented } from '@/components/molecules';
import { resolveCardHex } from '@/components/organisms';

type PanelPhase =
  | { kind: 'idle'; fileError?: string; fileErrorCode?: string }
  | { kind: 'valid'; fileName: string; rows: ImportAccountRowInput[] }
  | {
      kind: 'errors';
      fileName: string;
      rows: ImportAccountRowInput[];
      errors: ImportAccountError[];
    }
  | { kind: 'network-error'; fileName: string; rows: ImportAccountRowInput[] }
  | { kind: 'done'; count: number };

interface InstitutionRow {
  name?: string | null;
  brand_color_primary?: string | null;
}

const KNOWN_TYPES = new Set([
  'savings',
  'checking',
  'credit_card',
  'investment',
  'cash',
]);

const KNOWN_FIELDS = new Set<string>(IMPORT_ACCOUNT_FIELDS);

const ROW_LEVEL_ERROR_CODES = new Set([
  'import_account_exists',
  'import_row_repeated',
]);

function lastFourSpan(digits: string) {
  return <span className="whitespace-nowrap">•••• {digits}</span>;
}

/**
 * Ajustes → "Importar cuentas": downloads a live-bank Excel template and previews/imports
 * up to 100 accounts atomically through Postgres (`import_accounts`).
 */
/**
 * `titled={false}` when the page around it already carries the heading (its id must be
 * "import-accounts-title"): the panel then keeps only the explanation under it.
 */
export function ImportAccountsTabPanel({ titled = true }: { titled?: boolean } = {}) {
  const t = useTranslations('prefs.import');
  const te = useTranslations('errors');
  const locale = (useLocale() === 'en' ? 'en' : 'es') as Locale;

  const { data: rawInstitutions = [] } = useInstitutions();
  const institutions = useMemo(
    () =>
      (rawInstitutions as InstitutionRow[]).filter(
        (inst): inst is { name: string; brand_color_primary?: string | null } =>
          typeof inst.name === 'string' && inst.name.trim().length > 0,
      ),
    [rawInstitutions],
  );

  const bankCount = useMemo(
    () => extractTemplateBankNames(institutions, locale).length,
    [institutions, locale],
  );

  const bankColorByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const inst of institutions) {
      if (inst.brand_color_primary) {
        map.set(normalizeLookupKey(inst.name), resolveCardHex(inst.brand_color_primary));
      }
    }
    return map;
  }, [institutions]);

  const validateImport = useValidateAccountsImport();
  const commitImport = useCommitAccountsImport();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<PanelPhase>({ kind: 'idle' });
  const [errorFilter, setErrorFilter] = useState<'all' | 'only'>('all');
  const [isDownloading, setIsDownloading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const formatDbMessage = (code: string, params?: Record<string, string | number>): string => {
    const cleanCode = stripYbankPrefix(code);
    if (!isKnownDbErrorKey(cleanCode)) {
      return t('parseErrors.generic');
    }
    const stringParams = params
      ? Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))
      : undefined;
    return te(`db.${cleanCode}` as Parameters<typeof te>[0], stringParams);
  };

  const formatRowErrorLine = (err: ImportAccountError): string => {
    const message = formatDbMessage(err.code, err.params);
    const cleanCode = stripYbankPrefix(err.code);
    if (ROW_LEVEL_ERROR_CODES.has(cleanCode) || !KNOWN_FIELDS.has(err.field)) {
      return t('rowError', { row: err.row, message });
    }
    const column = t(`fields.${err.field as ImportAccountField}`);
    return t('rowColumnError', { row: err.row, column, message });
  };

  const handleDownloadTemplate = async () => {
    setIsDownloading(true);
    try {
      const fileName = await downloadAccountsTemplate({ institutions, locale });
      toast.success(t('downloadedToast', { file: fileName }));
    } catch {
      toast.error(t('downloadError'));
    } finally {
      setIsDownloading(false);
    }
  };

  const processSelectedFile = async (file: File) => {
    try {
      const rows = await readAccountsImportFile(file);
      const result = await validateImport.mutateAsync(rows);
      setErrorFilter('all');

      if (!result.ok || result.errors.length > 0) {
        setPhase({
          kind: 'errors',
          fileName: file.name,
          rows,
          errors: result.errors,
        });
        return;
      }

      setPhase({ kind: 'valid', fileName: file.name, rows });
    } catch (error) {
      if (error instanceof AccountImportParseError) {
        setPhase({
          kind: 'idle',
          fileError: t(`parseErrors.${error.code}`),
          fileErrorCode: error.code,
        });
        return;
      }
      if (error instanceof ImportAccountsRpcError && error.ref.key) {
        const msg = te(error.ref.key as Parameters<typeof te>[0], error.ref.params);
        setPhase({ kind: 'idle', fileError: msg });
        return;
      }
      setPhase({ kind: 'idle', fileError: t('parseErrors.generic') });
    }
  };

  const handleConfirmImport = async (fileName: string, rows: ImportAccountRowInput[]) => {
    try {
      const result = await commitImport.mutateAsync(rows);
      if (!result.ok || result.errors.length > 0) {
        setErrorFilter('all');
        setPhase({
          kind: 'errors',
          fileName,
          rows,
          errors: result.errors,
        });
        return;
      }
      setPhase({ kind: 'done', count: result.count || rows.length });
    } catch (error) {
      if (error instanceof ImportAccountsRpcError && error.ref.key) {
        if (error.ref.key === 'db.import_rows_invalid') {
          setPhase({
            kind: 'idle',
            fileError: te(error.ref.key as Parameters<typeof te>[0], error.ref.params),
          });
          return;
        }
      }
      setPhase({ kind: 'network-error', fileName, rows });
    }
  };

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const resetToIdle = () => {
    setErrorFilter('all');
    setPhase({ kind: 'idle' });
  };

  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      aria-label={t('fileInputLabel')}
      data-testid="import-accounts-file-input"
      className="sr-only"
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) {
          void processSelectedFile(file);
        }
      }}
    />
  );

  const renderPreviewRows = (
    rows: ImportAccountRowInput[],
    errorsByRow?: Map<number, ImportAccountError[]>,
  ) => {
    const visibleRows =
      errorsByRow && errorFilter === 'only'
        ? rows.filter((r) => (errorsByRow.get(r.row)?.length ?? 0) > 0)
        : rows;

    return (
      <ul aria-label={errorsByRow ? t('listAria') : t('waitingListAria')} className="flex flex-col">
        {visibleRows.map((row) => {
          const rowErrors = errorsByRow?.get(row.row) ?? [];
          const hasError = rowErrors.length > 0;
          const isCash = row.type === 'cash';
          const isCredit = row.type === 'credit_card';
          const chipColor = isCash
            ? undefined
            : row.institution
              ? bankColorByName.get(normalizeLookupKey(row.institution))
              : undefined;

          const typeLabel =
            row.type && KNOWN_TYPES.has(row.type)
              ? t(`types.${row.type as 'savings' | 'checking' | 'credit_card' | 'investment' | 'cash'}`)
              : row.type ?? t('unknownType');

          const metaParts: React.ReactNode[] = [];
          if (!isCash && row.institution) {
            metaParts.push(<span key="inst">{row.institution}</span>);
          } else if (!isCash && !row.institution) {
            metaParts.push(<span key="inst">{t('unknownBank')}</span>);
          }
          metaParts.push(<span key="type">{typeLabel}</span>);
          if (row.last4) {
            metaParts.push(lastFourSpan(row.last4));
          }

          const limitDisplay = formatPreviewMoney(row.credit_limit, row.currency);
          const availableDisplay = formatPreviewMoney(row.available, row.currency);
          const balanceDisplay = formatPreviewMoney(row.balance, row.currency);

          const creditMetaParts: string[] = [];
          if (limitDisplay) creditMetaParts.push(t('creditLimit', { amount: limitDisplay }));
          if (row.cutoff_day) creditMetaParts.push(t('cutoffDay', { day: row.cutoff_day }));
          if (row.payoff_day) creditMetaParts.push(t('payoffDay', { day: row.payoff_day }));

          return (
            <li
              key={row.row}
              data-testid={`import-preview-row-${row.row}`}
              className="flex items-start justify-between gap-3 sm:gap-4 border-b border-line py-3.5 first:border-t"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  aria-hidden="true"
                  style={chipColor ? { backgroundColor: chipColor } : undefined}
                  className={cn(
                    'mt-0.5 h-4 w-6 shrink-0 rounded-chip border border-line-strong',
                    !chipColor && (isCash ? 'bg-ink-2' : 'bg-surface-sunk'),
                  )}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="body-strong text-ink">{row.name ?? t('unnamed')}</span>
                    {errorsByRow && !hasError ? (
                      <Check
                        size={14}
                        strokeWidth={2}
                        aria-label={t('rowValidAria')}
                        className="shrink-0 text-credit"
                      />
                    ) : null}
                  </div>

                  <p className="small text-ink-2">
                    {metaParts.map((part, idx) => (
                      <span key={idx}>
                        {idx > 0 ? ', ' : null}
                        {part}
                      </span>
                    ))}
                  </p>

                  {row.debit_last4 ? (
                    <p data-testid="import-row-debit" className="small text-ink-2">
                      {t('debitAssociated')} {lastFourSpan(row.debit_last4)}
                    </p>
                  ) : null}

                  {isCredit && creditMetaParts.length > 0 ? (
                    <p
                      data-testid="import-row-credit"
                      data-limit={row.credit_limit ?? undefined}
                      data-cutoff={row.cutoff_day ?? undefined}
                      data-payoff={row.payoff_day ?? undefined}
                      className="small text-ink-2"
                    >
                      {creditMetaParts.join(', ')}
                    </p>
                  ) : null}

                  {hasError ? (
                    <div className="mt-1 flex flex-col gap-0.5">
                      {rowErrors.map((err, idx) => (
                        <p
                          key={`${err.field}-${err.code}-${idx}`}
                          data-testid="import-row-error"
                          data-code={stripYbankPrefix(err.code)}
                          data-field={err.field}
                          className="small text-debit"
                        >
                          {formatRowErrorLine(err)}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 flex-col items-end text-right">
                {isCredit ? (
                  <>
                    {availableDisplay ? (
                      <span
                        data-testid="import-row-available"
                        data-amount={row.available ?? undefined}
                        className={cn('amount', hasError ? 'text-ink-2' : 'text-ink')}
                      >
                        {availableDisplay}
                      </span>
                    ) : null}
                    <span className="label text-ink-2">{t('available')}</span>
                  </>
                ) : balanceDisplay ? (
                  <span className={cn('amount', hasError ? 'text-ink-2' : 'text-ink')}>
                    {balanceDisplay}
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  if (phase.kind === 'done') {
    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-5 pb-24 sm:py-8">
        {hiddenFileInput}
        <section aria-live="polite" className="flex flex-col items-start gap-3.5 py-2 sm:py-4">
          <YMark tone="ink" size={28} />
          <AchievementBadge
            data-testid="import-done"
            data-count={phase.count}
            label={t('doneBadge', { count: phase.count })}
            icon={<Check size={13} strokeWidth={2} />}
          />
          <h2 className="title text-ink">{t('doneTitle')}</h2>
          <p className="body text-ink-2 max-w-lg">{t('doneBody', { count: phase.count })}</p>
          <div className="flex flex-col sm:flex-row w-full sm:w-auto items-stretch sm:items-center gap-2.5 pt-1">
            <Link
              href="/accounts"
              className="inline-flex h-10 items-center justify-center rounded-control bg-action px-4 body-strong text-action-ink hover:bg-action-press focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {t('goToAccounts')}
            </Link>
            <Button variant="secondary" onClick={resetToIdle} className="w-full sm:w-auto">
              {t('importAnother')}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (phase.kind === 'valid') {
    const isCommitting = commitImport.isPending;
    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-5">
        {hiddenFileInput}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex flex-col gap-1 min-w-0">
            <h2 data-testid="import-ready-title" data-count={phase.rows.length} className="title-s text-ink">
              {t('readyTitle', { count: phase.rows.length })}
            </h2>
            <p className="small text-ink-2">{t('readySub', { file: phase.fileName })}</p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <Button
              variant="primary"
              size="sm"
              loading={isCommitting}
              loadingLabel={t('creating')}
              onClick={() => void handleConfirmImport(phase.fileName, phase.rows)}
              className="w-full sm:w-auto"
            >
              {t('createButton', { count: phase.rows.length })}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={isCommitting}
              onClick={openFilePicker}
              className="w-full sm:w-auto"
            >
              {t('changeFile')}
            </Button>
          </div>
        </div>

        {renderPreviewRows(phase.rows)}
      </div>
    );
  }

  if (phase.kind === 'errors') {
    const errorsByRow = new Map<number, ImportAccountError[]>();
    for (const err of phase.errors) {
      const list = errorsByRow.get(err.row) ?? [];
      list.push(err);
      errorsByRow.set(err.row, list);
    }
    const failingRowCount = errorsByRow.size;

    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-5">
        {hiddenFileInput}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex flex-col gap-1 min-w-0">
            <h2 data-testid="import-errors-title" data-count={failingRowCount} className="title-s text-debit">
              {t('errorsTitle', { count: failingRowCount })}
            </h2>
            <p className="small text-ink-2">{t('errorsSub', { file: phase.fileName })}</p>
          </div>
          <Button
            variant="primary"
            size="sm"
            loading={validateImport.isPending}
            loadingLabel={t('validating')}
            leftIcon={<Upload size={15} strokeWidth={2} />}
            onClick={openFilePicker}
            className="w-full sm:w-auto shrink-0"
          >
            {t('reuploadButton')}
          </Button>
        </div>

        <div className="flex">
          <Segmented<'all' | 'only'>
            aria-label={t('filterAria')}
            size="sm"
            fullWidth
            className="sm:w-auto"
            options={[
              { value: 'all', label: t('filterAll', { count: phase.rows.length }) },
              { value: 'only', label: t('filterOnlyErrors', { count: failingRowCount }) },
            ]}
            value={errorFilter}
            onChange={setErrorFilter}
          />
        </div>

        {renderPreviewRows(phase.rows, errorsByRow)}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="small text-ink-2">{t('fixRowsHint', { count: failingRowCount })}</p>
          <Button variant="secondary" disabled className="w-full sm:w-auto shrink-0">
            {t('createButton', { count: phase.rows.length })}
          </Button>
        </div>
      </div>
    );
  }

  if (phase.kind === 'network-error') {
    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-5">
        {hiddenFileInput}
        <div role="alert" className="border-y border-line py-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 data-testid="import-network-error" className="title-s text-debit">{t('networkTitle')}</h2>
            <p className="small text-ink-2">{t('networkBody', { count: phase.rows.length })}</p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              loading={commitImport.isPending}
              loadingLabel={t('creating')}
              onClick={() => void handleConfirmImport(phase.fileName, phase.rows)}
              className="w-full sm:w-auto"
            >
              {t('retry')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={commitImport.isPending}
              onClick={openFilePicker}
              className="w-full sm:w-auto"
            >
              {t('changeFile')}
            </Button>
          </div>
        </div>

        {renderPreviewRows(phase.rows)}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-6">
      {hiddenFileInput}
      <section aria-labelledby="import-accounts-title" className="flex flex-col gap-2">
        {titled ? (
          <h2 id="import-accounts-title" className="title text-ink">
            {t('title')}
          </h2>
        ) : null}
        <p className="body text-ink-2">{t('body')}</p>
      </section>

      {phase.fileError ? (
        <div
          role="alert"
          data-testid="import-file-error"
          data-code={phase.fileErrorCode}
          className="border-y border-line py-3"
        >
          <p className="small text-debit">{phase.fileError}</p>
        </div>
      ) : null}

      <ol className="flex flex-col">
        <li className="flex gap-3 border-t border-line py-5 first:border-t-0 first:pt-1">
          <span className="title-s tabular-nums w-5 shrink-0 text-ink">1</span>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="title-s text-ink">{t('step1Title')}</h3>
              <p className="small text-ink-2">{t('step1Body', { banks: bankCount })}</p>
            </div>
            <div>
              <Button
                variant="secondary"
                size="sm"
                loading={isDownloading}
                loadingLabel={t('downloading')}
                leftIcon={<Download size={15} strokeWidth={2} />}
                onClick={() => void handleDownloadTemplate()}
                className="w-full sm:w-auto"
              >
                {t('downloadButton')}
              </Button>
            </div>
          </div>
        </li>

        <li className="flex gap-3 border-t border-line py-5">
          <span className="title-s tabular-nums w-5 shrink-0 text-ink">2</span>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h3 className="title-s text-ink">{t('step2Title')}</h3>
              <p className="small text-ink-2">{t('step2Body')}</p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) {
                  void processSelectedFile(file);
                }
              }}
              className={cn(
                'rounded-tile border border-dashed px-5 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 text-center sm:text-left transition-colors duration-150',
                isDragging
                  ? 'border-action bg-surface-sunk'
                  : 'border-line-strong bg-surface',
              )}
            >
              <div className="flex flex-col gap-0.5">
                <span className="body-strong text-ink">{t('dropHint')}</span>
                <span className="small text-ink-2">{t('dropSub')}</span>
              </div>
              <Button
                variant="primary"
                loading={validateImport.isPending}
                loadingLabel={t('validating')}
                leftIcon={<Upload size={16} strokeWidth={2} />}
                onClick={openFilePicker}
                className="w-full sm:w-auto shrink-0"
              >
                {t('chooseFile')}
              </Button>
            </div>
          </div>
        </li>
      </ol>
    </div>
  );
}
