'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { Locale } from '@/shared/i18n/locales';
import { isKnownDbErrorKey } from '@/shared/i18n/error-lookup';
import { useAccounts, useCategories, useInstitutions } from '@/hooks/useCatalogs';
import {
  ImportAccountsRpcError,
  useCommitWorkbookImport,
  useValidateWorkbookImport,
} from '@/hooks/useImportAccounts';
import { useExportWorkbook } from '@/hooks/useExportWorkbook';
import {
  formatPreviewMoney,
  normalizeLookupKey,
  stripYbankPrefix,
} from '@/features/account-import/core/parse-rows';
import {
  AccountImportParseError,
  IMPORT_ACCOUNT_FIELDS,
  IMPORT_MOVEMENT_FIELDS,
  type ImportAccountError,
  type ImportAccountField,
  type ImportAccountRowInput,
  type ImportMovementField,
  type ImportWorkbookError,
  type ImportWorkbookRpcResult,
  type WorkbookImportInput,
} from '@/features/account-import/core/types';
import {
  failingRowCount,
  movementGroups,
  workbookSaveCounts,
} from '@/features/account-import/core/workbook-view';
import {
  downloadAccountsTemplate,
  extractTemplateBankNames,
} from '@/features/account-import/browser/build-template';
import { readWorkbookImportFile } from '@/features/account-import/browser/read-accounts-file';
import { cn } from '@/lib/utils';
import { AchievementBadge, Button, YMark } from '@/components/atoms';
import { Segmented } from '@/components/molecules';
import { resolveCardHex } from '@/components/organisms';

type PanelPhase =
  | { kind: 'idle'; fileError?: string; fileErrorCode?: string }
  | { kind: 'valid'; fileName: string; input: WorkbookImportInput; result: ImportWorkbookRpcResult }
  | {
      kind: 'errors';
      fileName: string;
      input: WorkbookImportInput;
      errors: ImportWorkbookError[];
    }
  | { kind: 'network-error'; fileName: string; input: WorkbookImportInput; result: ImportWorkbookRpcResult }
  | { kind: 'done'; accounts: number; movements: number };

interface AccountRow {
  name?: string | null;
  is_active?: boolean | null;
}

interface CategoryRow {
  name?: string | null;
  subcategories?: CategoryRow[] | null;
}

interface InstitutionRow {
  id?: string | null;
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
const KNOWN_MOVEMENT_FIELDS = new Set<string>(IMPORT_MOVEMENT_FIELDS);

const ROW_LEVEL_ERROR_CODES = new Set([
  'import_account_exists',
  'import_row_repeated',
]);

function lastFourSpan(digits: string) {
  return <span className="whitespace-nowrap">•••• {digits}</span>;
}

/**
 * Cuentas → "Importar cuentas": downloads a live Excel template (accounts and movements), previews
 * what each row will do, and imports up to 100 accounts and 2000 movements atomically through
 * Postgres (`import_workbook`). Also exports everything the person has to Excel.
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
        (inst): inst is { id?: string | null; name: string; brand_color_primary?: string | null } =>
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

  const { data: rawAccounts = [] } = useAccounts();
  const { data: rawCategories = [] } = useCategories();
  const accountNames = useMemo(
    () =>
      (rawAccounts as AccountRow[])
        .filter((acc) => acc.is_active !== false && typeof acc.name === 'string')
        .map((acc) => acc.name as string),
    [rawAccounts],
  );
  const categoryNames = useMemo(() => {
    const names: string[] = [];
    for (const parent of rawCategories as CategoryRow[]) {
      if (parent.name) names.push(parent.name);
      for (const child of parent.subcategories ?? []) {
        if (child.name) names.push(child.name);
      }
    }
    return names;
  }, [rawCategories]);

  // An account already in YBank shows its own card colour beside its movements.
  const existingColorByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of rawAccounts as (AccountRow & { color?: string | null })[]) {
      if (acc.name && acc.color) map.set(acc.name.trim().toLowerCase(), resolveCardHex(acc.color));
    }
    return map;
  }, [rawAccounts]);

  const validateImport = useValidateWorkbookImport();
  const commitImport = useCommitWorkbookImport();
  const exportWorkbook = useExportWorkbook();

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

  const formatMovementErrorLine = (err: ImportWorkbookError): string => {
    const message = formatDbMessage(err.code, err.params);
    if (!KNOWN_MOVEMENT_FIELDS.has(err.field)) {
      return t('movementRowErrorNoColumn', { row: err.row, message });
    }
    const column = t(`movementFields.${err.field as ImportMovementField}`);
    return t('movementRowError', { row: err.row, column, message });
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
      const fileName = await downloadAccountsTemplate({
        institutions,
        locale,
        accountNames,
        categoryNames,
      });
      toast.success(t('downloadedToast', { file: fileName }));
    } catch {
      toast.error(t('downloadError'));
    } finally {
      setIsDownloading(false);
    }
  };

  const handleExport = async () => {
    try {
      const fileName = await exportWorkbook.mutateAsync({ locale, institutions });
      toast.success(t('exportedToast', { file: fileName }));
    } catch {
      toast.error(t('exportError'));
    }
  };

  const processSelectedFile = async (file: File) => {
    try {
      const input = await readWorkbookImportFile(file);
      const result = await validateImport.mutateAsync(input);
      setErrorFilter('all');

      if (!result.ok || result.errors.length > 0) {
        setPhase({
          kind: 'errors',
          fileName: file.name,
          input,
          errors: result.errors,
        });
        return;
      }

      setPhase({ kind: 'valid', fileName: file.name, input, result });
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

  const handleConfirmImport = async (
    fileName: string,
    input: WorkbookImportInput,
    preview: ImportWorkbookRpcResult,
  ) => {
    try {
      const result = await commitImport.mutateAsync(input);
      if (!result.ok || result.errors.length > 0) {
        setErrorFilter('all');
        setPhase({
          kind: 'errors',
          fileName,
          input,
          errors: result.errors,
        });
        return;
      }
      setPhase({
        kind: 'done',
        accounts: result.accounts.count,
        movements: result.movements.created,
      });
    } catch (error) {
      if (error instanceof ImportAccountsRpcError && error.ref.key) {
        if (
          error.ref.key === 'db.import_rows_invalid' ||
          error.ref.key === 'db.import_workbook_empty' ||
          error.ref.key === 'db.import_movements_too_many' ||
          error.ref.key === 'db.import_changed'
        ) {
          setPhase({
            kind: 'idle',
            fileError: te(error.ref.key as Parameters<typeof te>[0], error.ref.params),
          });
          return;
        }
      }
      setPhase({ kind: 'network-error', fileName, input, result: preview });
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

  const accountChipColor = (name: string | null, institution: string | null, type: string | null) => {
    if (type === 'cash') return undefined;
    if (institution) return bankColorByName.get(normalizeLookupKey(institution));
    return name ? existingColorByName.get(name.trim().toLowerCase()) : undefined;
  };

  const confirmLabel = (input: WorkbookImportInput, result: ImportWorkbookRpcResult | null) => {
    const counts = workbookSaveCounts(input, result);
    if (counts.accounts > 0 && counts.movements > 0) {
      return t('createBoth', { accounts: counts.accounts, movements: counts.movements });
    }
    if (counts.accounts > 0) return t('createButton', { count: counts.accounts });
    return t('createMovements', { count: counts.movements });
  };

  const renderMovementGroups = (input: WorkbookImportInput, result: ImportWorkbookRpcResult) => {
    const groups = movementGroups(input, result);
    if (groups.length === 0) return null;
    return (
      <section aria-labelledby="import-movements-title" data-testid="import-movements" className="flex flex-col gap-2">
        <h3 id="import-movements-title" className="title-s text-ink">
          {t('movementsTitle')}
        </h3>
        <ul aria-label={t('movementsAria')} className="flex flex-col">
          {groups.map((group) => {
            const file = group.fileAccount;
            const effect = group.effect;
            const chipColor = accountChipColor(group.name, file?.institution ?? null, file?.type ?? effect?.type ?? null);
            const isCredit = (file?.type ?? effect?.type) === 'credit_card';
            const notes: string[] = [];
            if (file) {
              const typed = formatPreviewMoney(isCredit ? file.available : file.balance, file.currency);
              if (typed) notes.push(t('movementNewAccount', { amount: typed }));
            } else if (effect) {
              if (effect.newCount > 0) {
                notes.push(
                  isCredit && effect.availableBefore && effect.availableAfter
                    ? t('movementAvailableChange', {
                        before: formatPreviewMoney(effect.availableBefore, effect.currency) ?? '',
                        after: formatPreviewMoney(effect.availableAfter, effect.currency) ?? '',
                      })
                    : t('movementBalanceChange', {
                        before: formatPreviewMoney(effect.balanceBefore, effect.currency) ?? '',
                        after: formatPreviewMoney(effect.balanceAfter, effect.currency) ?? '',
                      }),
                );
              } else {
                notes.push(t('movementBalanceSame'));
              }
              if (group.history > 0) notes.push(t('movementHistory', { count: group.history }));
            }
            if (group.exists > 0) notes.push(t('movementExists', { count: group.exists }));

            return (
              <li
                key={group.key}
                data-testid="import-movement-group"
                data-account={group.name}
                data-count={group.count}
                data-history={group.history}
                data-new={group.new}
                data-exists={group.exists}
                data-balance-before={effect?.balanceBefore ?? undefined}
                data-balance-after={effect?.balanceAfter ?? undefined}
                className="flex items-start justify-between gap-3 sm:gap-4 border-b border-line py-3.5 first:border-t"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span
                    aria-hidden="true"
                    style={chipColor ? { backgroundColor: chipColor } : undefined}
                    className={cn(
                      'mt-0.5 h-4 w-6 shrink-0 rounded-chip border border-line-strong',
                      !chipColor && 'bg-surface-sunk',
                    )}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="body-strong text-ink">{group.name}</span>
                    {notes.map((note, idx) => (
                      <p key={idx} className="small text-ink-2">
                        {note}
                      </p>
                    ))}
                  </div>
                </div>
                <span className="shrink-0 small text-ink-2 tabular-nums">
                  {t('movementCount', { count: group.count })}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };

  const renderMovementErrors = (errors: ImportWorkbookError[]) => {
    const movementErrors = errors.filter((e) => e.sheet === 'movements');
    if (movementErrors.length === 0) return null;
    return (
      <section aria-labelledby="import-movement-errors-title" className="flex flex-col gap-2">
        <h3 id="import-movement-errors-title" className="title-s text-ink">
          {t('movementsTitle')}
        </h3>
        <ul aria-label={t('movementErrorsAria')} className="flex flex-col border-y border-line py-2.5 gap-1">
          {movementErrors.map((err, idx) => (
            <li
              key={`${err.row}-${err.field}-${err.code}-${idx}`}
              data-testid="import-movement-error"
              data-row={err.row}
              data-field={err.field}
              data-code={stripYbankPrefix(err.code)}
              className="small text-debit"
            >
              {formatMovementErrorLine(err)}
            </li>
          ))}
        </ul>
      </section>
    );
  };

  if (phase.kind === 'done') {
    const onlyMovements = phase.accounts === 0;
    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-5 pb-24 sm:py-8">
        {hiddenFileInput}
        <section aria-live="polite" className="flex flex-col items-start gap-3.5 py-2 sm:py-4">
          <YMark tone="ink" size={28} />
          <AchievementBadge
            data-testid="import-done"
            data-count={phase.accounts}
            data-movements={phase.movements}
            label={
              onlyMovements
                ? t('doneMovementsBadge', { count: phase.movements })
                : t('doneBadge', { count: phase.accounts })
            }
            icon={<Check size={13} strokeWidth={2} />}
          />
          <h2 className="title text-ink">{onlyMovements ? t('doneMovementsTitle') : t('doneTitle')}</h2>
          {onlyMovements ? null : (
            <p className="body text-ink-2 max-w-lg">{t('doneBody', { count: phase.accounts })}</p>
          )}
          {phase.movements > 0 ? (
            <p className="body text-ink-2 max-w-lg">{t('doneMovementsBody', { count: phase.movements })}</p>
          ) : null}
          <div className="flex flex-col sm:flex-row w-full sm:w-auto items-stretch sm:items-center gap-2.5 pt-1">
            <Link
              href={onlyMovements ? '/transactions' : '/accounts'}
              data-testid="import-done-link"
              className="inline-flex h-10 items-center justify-center rounded-control bg-action px-4 body-strong text-action-ink hover:bg-action-press focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2"
            >
              {onlyMovements ? t('goToMovements') : t('goToAccounts')}
            </Link>
            <Button
              variant="secondary"
              data-testid="import-another-button"
              onClick={resetToIdle}
              className="w-full sm:w-auto"
            >
              {t('importAnother')}
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (phase.kind === 'valid') {
    const isCommitting = commitImport.isPending;
    const counts = workbookSaveCounts(phase.input, phase.result);
    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-5">
        {hiddenFileInput}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex flex-col gap-1 min-w-0">
            <h2
              data-testid="import-ready-title"
              data-count={counts.accounts}
              data-movements={counts.movements}
              className="title-s text-ink"
            >
              {counts.accounts > 0
                ? t('readyTitle', { count: counts.accounts })
                : t('readyMovementsTitle', { count: counts.movements })}
            </h2>
            <p className="small text-ink-2">
              {phase.input.movements.length > 0
                ? t('readySubMovements', { file: phase.fileName, count: phase.input.movements.length })
                : t('readySub', { file: phase.fileName })}
            </p>
            {counts.nothingToSave ? (
              <p data-testid="import-nothing-new" className="small text-ink-2">
                {t('nothingNew')}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <Button
              variant="primary"
              size="sm"
              data-testid="import-create-button"
              data-accounts={counts.accounts}
              data-movements={counts.movements}
              loading={isCommitting}
              loadingLabel={t('creating')}
              disabled={counts.nothingToSave}
              onClick={() => void handleConfirmImport(phase.fileName, phase.input, phase.result)}
              className="w-full sm:w-auto"
            >
              {confirmLabel(phase.input, phase.result)}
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

        {phase.input.accounts.length > 0 ? renderPreviewRows(phase.input.accounts) : null}
        {renderMovementGroups(phase.input, phase.result)}
      </div>
    );
  }

  if (phase.kind === 'errors') {
    const errorsByRow = new Map<number, ImportAccountError[]>();
    for (const err of phase.errors) {
      if (err.sheet !== 'accounts') continue;
      const list = errorsByRow.get(err.row) ?? [];
      list.push(err);
      errorsByRow.set(err.row, list);
    }
    const failingRows = failingRowCount(phase.errors);
    const accountFailingRows = errorsByRow.size;

    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-5">
        {hiddenFileInput}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex flex-col gap-1 min-w-0">
            <h2 data-testid="import-errors-title" data-count={failingRows} className="title-s text-debit">
              {t('errorsTitle', { count: failingRows })}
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

        {phase.input.accounts.length > 0 ? (
          <>
            <div className="flex">
              <Segmented<'all' | 'only'>
                aria-label={t('filterAria')}
                size="sm"
                fullWidth
                className="sm:w-auto"
                options={[
                  { value: 'all', label: t('filterAll', { count: phase.input.accounts.length }) },
                  { value: 'only', label: t('filterOnlyErrors', { count: accountFailingRows }) },
                ]}
                value={errorFilter}
                onChange={setErrorFilter}
              />
            </div>

            {renderPreviewRows(phase.input.accounts, errorsByRow)}
          </>
        ) : null}

        {renderMovementErrors(phase.errors)}

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="small text-ink-2">{t('fixRowsHint', { count: failingRows })}</p>
          <Button
            variant="secondary"
            disabled
            data-testid="import-create-button"
            data-accounts={phase.input.accounts.length}
            data-movements={phase.input.movements.length}
            className="w-full sm:w-auto shrink-0"
          >
            {confirmLabel(phase.input, null)}
          </Button>
        </div>
      </div>
    );
  }

  if (phase.kind === 'network-error') {
    const rowCount = phase.input.accounts.length + phase.input.movements.length;
    return (
      <div className="mx-auto w-full max-w-3xl px-5 md:px-6 lg:px-10 pt-6 pb-24 sm:pb-10 flex flex-col gap-5">
        {hiddenFileInput}
        <div role="alert" className="border-y border-line py-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 data-testid="import-network-error" className="title-s text-debit">{t('networkTitle')}</h2>
            <p className="small text-ink-2">{t('networkBody', { count: rowCount })}</p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              data-testid="import-retry-button"
              loading={commitImport.isPending}
              loadingLabel={t('creating')}
              onClick={() => void handleConfirmImport(phase.fileName, phase.input, phase.result)}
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

        {phase.input.accounts.length > 0 ? renderPreviewRows(phase.input.accounts) : null}
        {renderMovementGroups(phase.input, phase.result)}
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
                data-testid="import-template-button"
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

      <section
        aria-labelledby="export-workbook-title"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-line pt-5"
      >
        <div className="flex flex-col gap-1">
          <h3 id="export-workbook-title" className="title-s text-ink">
            {t('exportTitle')}
          </h3>
          <p className="small text-ink-2">{t('exportBody')}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          data-testid="export-workbook-button"
          loading={exportWorkbook.isPending}
          loadingLabel={t('exporting')}
          leftIcon={<FileSpreadsheet size={15} strokeWidth={2} />}
          onClick={() => void handleExport()}
          className="w-full sm:w-auto shrink-0"
        >
          {t('exportButton')}
        </Button>
      </section>
    </div>
  );
}
