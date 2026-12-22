'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, TOUCH_AREA_Y } from '@/components/atoms';
import {
  DatePicker,
  SearchSelect,
  Segmented,
  TextInput,
  type DateRangeValue,
  type SearchSelectOption,
} from '@/components/molecules';

export type FilterTypeOption = 'expense' | 'income' | 'transfer' | null;

export interface ActiveFilterChipItem {
  id: string;
  label: string;
  onRemove: () => void;
}

export interface FilterBarProps {
  type: FilterTypeOption;
  onTypeChange: (type: FilterTypeOption) => void;
  categoryId: string | null;
  onCategoryChange: (categoryId: string | null) => void;
  categoryOptions: SearchSelectOption[];
  startDate: string | null;
  endDate: string | null;
  onDateRangeChange: (range: DateRangeValue) => void;
  search?: string;
  onSearchChange?: (query: string) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
  filterCountOverride?: number;
  activeChips?: ActiveFilterChipItem[];
  extraActions?: React.ReactNode;
  /** Text, or text with a short form for narrow screens (Cuentas' lens titles). */
  title?: React.ReactNode;
  hideControls?: boolean;
  bare?: boolean;
  ledger?: boolean;
  className?: string;
}

type SegmentedFilterValue = 'all' | 'income' | 'expense' | 'transfer';

const TYPE_VALUES: SegmentedFilterValue[] = ['all', 'income', 'expense', 'transfer'];

/** Flat transaction FilterBar composed from Segmented, SearchSelect, and DatePicker. */
export function FilterBar({
  type,
  onTypeChange,
  categoryId,
  onCategoryChange,
  categoryOptions,
  startDate,
  endDate,
  onDateRangeChange,
  search,
  onSearchChange,
  onClearFilters,
  hasActiveFilters,
  filterCountOverride,
  activeChips = [],
  extraActions,
  title,
  hideControls = false,
  bare = false,
  ledger = false,
  className,
}: FilterBarProps) {
  const t = useTranslations('movements');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const TYPE_OPTIONS = TYPE_VALUES.map((value) => ({
    value,
    label: t(`types.${value}`),
    testId: `filter-type-${value}`,
  }));
  const segmentedValue: SegmentedFilterValue = type ?? 'all';
  const categorySelectOptions: SearchSelectOption[] = [
    { id: '', label: t('allCategories') },
    ...categoryOptions,
  ];
  const ledgerFilterCount =
    filterCountOverride ??
    ((type ? 1 : 0) +
      (categoryId && type !== 'transfer' ? 1 : 0) +
      (startDate || endDate ? 1 : 0));
  const advancedFilterCount =
    (categoryId && type !== 'transfer' ? 1 : 0) +
    (startDate || endDate ? 1 : 0) +
    (search && search.trim() ? 1 : 0);

  const typeSegmented = (
    <Segmented<SegmentedFilterValue>
      aria-label={t('filterByType')}
      size="sm"
      options={TYPE_OPTIONS}
      value={segmentedValue}
      onChange={(next) => {
        if (next === 'all') {
          onTypeChange(null);
          return;
        }
        onTypeChange(ledger && next === type ? null : next);
      }}
      className={ledger ? 'w-full sm:w-auto [&_button]:flex-1 sm:[&_button]:flex-none' : undefined}
    />
  );

  if (ledger) {
    // Phones (owner approved the Movimientos critique on 2026-12-21, point 6): the search is one
    // pill and «Filtros» sits inside its right end as an icon, with its count; tablet and desktop
    // keep the button beside the field.
    const inside = Boolean(onSearchChange);
    return (
      <div className={cn('flex flex-col gap-3', className)}>
        <div className="relative flex items-center gap-2">
          {onSearchChange ? (
            <div className="relative flex-1 min-w-0">
              <Search
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2"
              />
              <TextInput
                value={search ?? ''}
                placeholder={t('search')}
                aria-label={t('searchLabel')}
                data-testid="filter-search"
                onChange={(e) => onSearchChange(e.target.value)}
                className={cn('pl-9 max-md:rounded-full', hasActiveFilters ? 'max-md:pr-24' : 'max-md:pr-14')}
              />
            </div>
          ) : null}

          <div
            data-testid="filter-advanced-group"
            data-inside={inside ? 'true' : 'false'}
            className={cn(
              'inline-flex items-stretch rounded-control shrink-0 overflow-hidden',
              hasActiveFilters && 'border border-line-strong bg-surface',
              inside &&
                'max-md:absolute max-md:right-1.5 max-md:top-1/2 max-md:-translate-y-1/2 max-md:rounded-full max-md:border-0 max-md:bg-transparent',
            )}
          >
            <Button
              variant={
                hasActiveFilters ? 'ghost' : showAdvanced ? 'secondary' : 'ghost'
              }
              size="sm"
              leftIcon={<SlidersHorizontal size={14} strokeWidth={2} />}
              data-testid="filter-advanced-toggle"
              data-count={ledgerFilterCount > 0 ? ledgerFilterCount : undefined}
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((prev) => !prev)}
              className={cn(
                hasActiveFilters && 'rounded-none',
                inside && 'max-md:rounded-full max-md:px-2.5',
                // The count stays in view on phones, where the word is read but not shown.
                inside && ledgerFilterCount > 0 && 'max-md:after:content-[attr(data-count)] max-md:after:tabular-nums',
              )}
            >
              <span className={inside ? 'max-md:sr-only' : undefined}>
                {ledgerFilterCount > 0
                  ? t('filtersCount', { count: ledgerFilterCount })
                  : t('filters')}
              </span>
            </Button>

            {hasActiveFilters ? (
              <button
                type="button"
                aria-label={t('clear')}
                title={t('clear')}
                onClick={onClearFilters}
                className="inline-flex w-8 items-center justify-center border-l border-line text-ink-2 hover:bg-surface-sunk hover:text-ink transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-[-2px]"
              >
                <X size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        {showAdvanced ? (
          <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-3">
            {typeSegmented}

            {type !== 'transfer' ? (
              <div className="w-full sm:w-52">
                <SearchSelect
                  options={categorySelectOptions}
                  value={categoryId ?? ''}
                  placeholder={t('category')}
                  aria-label={t('filterByCategory')}
                  onChange={(val) => onCategoryChange(val || null)}
                />
              </div>
            ) : null}

            <div className="w-full sm:w-52">
              <DatePicker
                mode="range"
                startDate={startDate}
                endDate={endDate}
                placeholder={t('dateRange')}
                aria-label={t('filterByDate')}
                onRangeChange={onDateRangeChange}
              />
            </div>
          </div>
        ) : null}

        {activeChips.length > 0 ? (
          <div
            role="region"
            aria-label={t('filterChips.region')}
            className="flex flex-wrap items-center gap-1.5 pointer-coarse:gap-2"
          >
            {/* The whole chip removes its filter: a 12 px X alone is missed with a thumb. 36 px tall on
                touch, 8 px apart, so each chip's 44 px tap area stays clear of the next row's. */}
            {activeChips.map((chip) => (
              <span key={chip.id} data-testid="filter-chip" data-filter={chip.id} className="inline-flex">
                <button
                  type="button"
                  data-testid={`filter-chip-remove-${chip.id}`}
                  aria-label={t('filterChips.remove', { label: chip.label })}
                  onClick={chip.onRemove}
                  className={cn(
                    TOUCH_AREA_Y,
                    'group relative inline-flex items-center gap-1.5 rounded-chip border border-line bg-surface px-2 py-1 pointer-coarse:min-h-9 label text-ink hover:bg-surface-sunk transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                  )}
                >
                  <span>{chip.label}</span>
                  <X size={12} strokeWidth={2} aria-hidden="true" className="text-ink-2 group-hover:text-ink" />
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  if (bare) {
    if (hideControls) {
      return title ? <h2 className="title text-ink truncate">{title}</h2> : null;
    }

    return (
      <div className={cn('flex flex-col gap-3', className)}>
        {/* One line, one height, with or without filters (SKILL §8): nothing wraps or pushes the
            list down; a long title truncates and "Limpiar" is icon-only on a phone. */}
        <div className="flex min-h-9 flex-nowrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {title ? <h2 className="title min-w-0 truncate text-ink">{title}</h2> : null}
            <div className="hidden md:block">{typeSegmented}</div>
          </div>

          <div className="flex items-center gap-1.5">
            {hasActiveFilters ? (
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<RotateCcw size={14} strokeWidth={2} />}
                onClick={onClearFilters}
                aria-label={t('clear')}
              >
                <span className="max-sm:hidden">{t('clear')}</span>
              </Button>
            ) : null}

            <Button
              variant={
                showAdvanced || advancedFilterCount > 0 ? 'secondary' : 'ghost'
              }
              size="sm"
              leftIcon={<SlidersHorizontal size={14} strokeWidth={2} />}
              data-testid="filter-advanced-toggle"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((prev) => !prev)}
            >
              {advancedFilterCount > 0
                ? t('filtersDot', { count: advancedFilterCount })
                : t('filters')}
            </Button>

            {extraActions}
          </div>
        </div>

        {showAdvanced ? (
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 border-t border-line pt-3">
            <div className="md:hidden">{typeSegmented}</div>

            {onSearchChange ? (
              <div className="relative flex-1 min-w-48 sm:max-w-xs">
                <Search
                  size={16}
                  strokeWidth={2}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2"
                />
                <TextInput
                  value={search ?? ''}
                  placeholder={t('searchDescription')}
                  aria-label={t('searchLabel')}
                  onChange={(e) => onSearchChange(e.target.value)}
                  className="pl-9"
                />
              </div>
            ) : null}

            {type !== 'transfer' ? (
              <div className="w-full sm:w-48">
                <SearchSelect
                  options={categorySelectOptions}
                  value={categoryId ?? ''}
                  placeholder={t('category')}
                  aria-label={t('filterByCategory')}
                  onChange={(val) => onCategoryChange(val || null)}
                />
              </div>
            ) : null}

            <div className="w-full sm:w-48">
              <DatePicker
                mode="range"
                startDate={startDate}
                endDate={endDate}
                placeholder={t('dateRange')}
                aria-label={t('filterByDate')}
                onRangeChange={onDateRangeChange}
              />
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-panel border border-line bg-surface p-3 sm:p-4',
        className,
      )}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <Segmented<SegmentedFilterValue>
          aria-label={t('filterByType')}
          options={TYPE_OPTIONS}
          value={segmentedValue}
          onChange={(next) =>
            onTypeChange(next === 'all' ? null : next)
          }
        />

        {onSearchChange ? (
          <div className="relative flex-1 lg:max-w-xs">
            <Search
              size={16}
              strokeWidth={2}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2"
            />
            <TextInput
              value={search ?? ''}
              placeholder={t('searchDescription')}
              aria-label={t('searchLabel')}
              onChange={(e) => onSearchChange(e.target.value)}
              className="pl-9"
            />
          </div>
        ) : null}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
        {type !== 'transfer' ? (
          <div className="sm:w-64">
            <SearchSelect
              options={categorySelectOptions}
              value={categoryId ?? ''}
              placeholder={t('category')}
              aria-label={t('filterByCategory')}
              onChange={(val) => onCategoryChange(val || null)}
            />
          </div>
        ) : null}

        <div className="sm:w-64">
          <DatePicker
            mode="range"
            startDate={startDate}
            endDate={endDate}
            placeholder={t('dateRange')}
            aria-label={t('filterByDate')}
            onRangeChange={onDateRangeChange}
          />
        </div>

        <div className="flex items-center justify-end gap-2 sm:ml-auto">
          {hasActiveFilters ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RotateCcw size={14} strokeWidth={2} />}
              onClick={onClearFilters}
            >
              {t('clear')}
            </Button>
          ) : null}
          {extraActions}
        </div>
      </div>
    </div>
  );
}
