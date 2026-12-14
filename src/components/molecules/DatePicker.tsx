'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';
import { INTL_LOCALE } from '@/shared/i18n/catalogs';
import { shortDate } from '@/shared/i18n/format';
import type { Locale } from '@/shared/i18n/locales';
import { cn } from '@/lib/utils';
import { describedBy, useFieldControl } from './Field';
import { getFocusableElements, getNextTrappedFocusIndex } from '@/lib/focus-trap';
import { IconButton } from '@/components/atoms';
import {
  formatLocalDate,
  getCalendarPresets,
  moveCalendarDate,
  parseLocalDate,
  resolvePopoverAlign,
} from './date-picker';

export interface DateRangeValue {
  startDate: string | null;
  endDate: string | null;
}

export interface DatePickerProps {
  mode?: 'single' | 'range';
  value?: string | null;
  onChange?: (date: string | null) => void;
  startDate?: string | null;
  endDate?: string | null;
  onRangeChange?: (range: DateRangeValue) => void;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

// 2026-11-30 was a Monday: seven days from it give the week's narrow names, Monday first.
const weekdayNames = (locale: Locale) => {
  const f = new Intl.DateTimeFormat(INTL_LOCALE[locale], { weekday: 'narrow' });
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(2026, 10, 30 + i)));
};

/** Accessible flat local-date calendar picker for single dates or date ranges. */
export function DatePicker({
  mode = 'single',
  value = null,
  onChange,
  startDate = null,
  endDate = null,
  onRangeChange,
  placeholder: placeholderProp,
  disabled = false,
  id,
  'aria-label': ariaLabel,
  className,
}: DatePickerProps) {
  const dialogId = useId();
  // Inside a Field the button reads as its visible label plus the chosen date.
  const field = useFieldControl(id);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const tc = useTranslations('common');
  const locale = useLocale() as Locale;
  const placeholder = placeholderProp ?? tc('pickDate');
  const [isOpen, setIsOpen] = useState(false);
  const [align, setAlign] = useState<'left' | 'right'>('left');
  const [focusedDate, setFocusedDate] = useState<string>(() => formatLocalDate(new Date()));
  const [viewMonth, setViewMonth] = useState<Date>(() => {
    const initial =
      mode === 'single'
        ? value
          ? parseLocalDate(value)
          : null
        : startDate
          ? parseLocalDate(startDate)
          : null;
    return initial ?? new Date();
  });

  const focusCalendarDay = (iso: string) => {
    requestAnimationFrame(() => {
      const target =
        dialogRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${iso}"]:not(:disabled)`) ??
        dialogRef.current?.querySelector<HTMLButtonElement>('button[data-date]:not(:disabled)');
      target?.focus();
    });
  };

  const closePicker = (restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleOutside = (event: PointerEvent) => {
      if (
        wrapperRef.current &&
        !wrapperRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsOpen(false);
        requestAnimationFrame(() => triggerRef.current?.focus());
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const currentIndex = active ? focusables.indexOf(active) : -1;
        const nextIndex = getNextTrappedFocusIndex(
          focusables.length,
          currentIndex,
          event.shiftKey,
        );
        if (nextIndex !== -1) {
          event.preventDefault();
          focusables[nextIndex]?.focus();
        }
      }
    };

    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const toggleOpen = () => {
    if (disabled) {
      return;
    }
    if (!isOpen) {
      const anchor =
        mode === 'single'
          ? value
            ? parseLocalDate(value)
            : null
          : startDate
            ? parseLocalDate(startDate)
            : null;
      const targetMonth = anchor ?? new Date();
      const targetFocus = formatLocalDate(anchor ?? new Date());
      setViewMonth(targetMonth);
      setFocusedDate(targetFocus);

      if (typeof window !== 'undefined' && triggerRef.current) {
        const rect = triggerRef.current.getBoundingClientRect();
        const popoverWidth = window.innerWidth >= 640 ? 416 : 288;
        setAlign(
          resolvePopoverAlign({
            triggerLeft: rect.left,
            triggerRight: rect.right,
            viewportWidth: window.innerWidth,
            popoverWidth,
          }),
        );
      }

      setIsOpen(true);
      focusCalendarDay(targetFocus);
      return;
    }
    closePicker(true);
  };

  const today = new Date();
  const presets = getCalendarPresets(today);

  const isHoyActive =
    mode === 'single'
      ? value === presets.today
      : startDate === presets.today && endDate === presets.today;
  const isAyerActive =
    mode === 'single'
      ? value === presets.yesterday
      : startDate === presets.yesterday && endDate === presets.yesterday;
  const isEsteMesActive =
    mode === 'range' &&
    startDate === presets.thisMonthStart &&
    endDate === presets.thisMonthEnd;
  const isMesPasadoActive =
    mode === 'range' &&
    startDate === presets.lastMonthStart &&
    endDate === presets.lastMonthEnd;

  const applyPreset = (start: string | null, end: string | null) => {
    if (mode === 'range') {
      onRangeChange?.({ startDate: start, endDate: end });
    } else {
      onChange?.(start);
    }
    closePicker(true);
  };

  const handleDaySelect = (day: Date) => {
    const dayStr = formatLocalDate(day);
    if (mode === 'single') {
      onChange?.(dayStr);
      closePicker(true);
      return;
    }

    if (!startDate || (startDate && endDate)) {
      onRangeChange?.({ startDate: dayStr, endDate: null });
      return;
    }

    const startParsed = parseLocalDate(startDate);
    if (startParsed && day < startParsed) {
      onRangeChange?.({ startDate: dayStr, endDate: null });
    } else {
      onRangeChange?.({ startDate, endDate: dayStr });
      closePicker(true);
    }
  };

  const handleDayKeyDown = (day: Date, event: React.KeyboardEvent<HTMLButtonElement>) => {
    const nextDate = moveCalendarDate(day, event.key);
    if (!nextDate) {
      return;
    }
    event.preventDefault();
    const nextIso = formatLocalDate(nextDate);
    if (!isSameMonth(nextDate, viewMonth)) {
      setViewMonth(nextDate);
    }
    setFocusedDate(nextIso);
    focusCalendarDay(nextIso);
  };

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(viewMonth), { weekStartsOn: 1 }),
  });
  const hasFocusedDayInView = days.some(
    (day) => isSameMonth(day, viewMonth) && formatLocalDate(day) === focusedDate,
  );
  const firstInMonthIso = formatLocalDate(startOfMonth(viewMonth));

  const formatDisplayDate = (iso: string) => shortDate(iso, locale, { withYear: true });

  const startParsed = startDate ? parseLocalDate(startDate) : null;
  const endParsed = endDate ? parseLocalDate(endDate) : null;

  const displayLabel =
    mode === 'single'
      ? value
        ? formatDisplayDate(value)
        : placeholder
      : startDate && endDate
        ? `${formatDisplayDate(startDate)} – ${formatDisplayDate(endDate)}`
        : startDate
          ? tc('since', { date: formatDisplayDate(startDate) })
          : placeholder;

  const hasValue = mode === 'single' ? Boolean(value) : Boolean(startDate);
  const monthTitle = new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long', year: 'numeric' }).format(viewMonth);
  const capitalizedMonth =
    monthTitle.charAt(0).toUpperCase() + monthTitle.slice(1);

  return (
    <div ref={wrapperRef} className={cn('relative inline-block w-full', className)}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel ?? (field ? undefined : placeholder)}
        aria-labelledby={!ariaLabel && field && id ? `${field.labelId} ${id}` : undefined}
        aria-describedby={describedBy(field?.messageId)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? dialogId : undefined}
        onClick={toggleOpen}
        className={cn(
          'flex h-10 w-full items-center justify-between gap-2 rounded-control border border-line-strong bg-surface px-3 body transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
          hasValue ? 'text-ink' : 'text-ink-2',
          disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:border-ink-2',
        )}
      >
        <span className="truncate tabular-nums">{displayLabel}</span>
        <Calendar size={16} strokeWidth={2} className="text-ink-2 shrink-0" />
      </button>

      {isOpen ? (
        <div
          ref={dialogRef}
          id={dialogId}
          role="dialog"
          aria-label={tc('datePicker')}
          className={cn(
            'absolute top-full mt-1.5 flex flex-col sm:flex-row max-w-[calc(100vw-2rem)] rounded-panel border border-line-strong bg-surface-raised shadow-overlay z-dropdown overflow-hidden',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          <div className="flex flex-row sm:flex-col gap-1 border-b sm:border-b-0 sm:border-r border-line bg-surface-sunk p-2 sm:w-32 overflow-x-auto">
            <PresetButton
              label={tc('today')}
              active={isHoyActive}
              onClick={() =>
                applyPreset(
                  isHoyActive ? null : presets.today,
                  isHoyActive ? null : presets.today,
                )
              }
            />
            <PresetButton
              label={tc('yesterday')}
              active={isAyerActive}
              onClick={() =>
                applyPreset(
                  isAyerActive ? null : presets.yesterday,
                  isAyerActive ? null : presets.yesterday,
                )
              }
            />
            {mode === 'range' ? (
              <>
                <PresetButton
                  label={tc('thisMonth')}
                  active={isEsteMesActive}
                  onClick={() =>
                    applyPreset(
                      isEsteMesActive ? null : presets.thisMonthStart,
                      isEsteMesActive ? null : presets.thisMonthEnd,
                    )
                  }
                />
                <PresetButton
                  label={tc('lastMonth')}
                  active={isMesPasadoActive}
                  onClick={() =>
                    applyPreset(
                      isMesPasadoActive ? null : presets.lastMonthStart,
                      isMesPasadoActive ? null : presets.lastMonthEnd,
                    )
                  }
                />
              </>
            ) : null}
          </div>

          <div className="p-3.5 w-full max-w-72 sm:w-72 bg-surface-raised">
            <div className="flex items-center justify-between mb-3">
              <IconButton
                size="sm"
                variant="ghost"
                aria-label={tc('prevMonth')}
                onClick={() => {
                  const prev = subMonths(viewMonth, 1);
                  setViewMonth(prev);
                  setFocusedDate(formatLocalDate(startOfMonth(prev)));
                }}
              >
                <ChevronLeft size={16} strokeWidth={2} />
              </IconButton>
              <span className="title-s text-ink">{capitalizedMonth}</span>
              <IconButton
                size="sm"
                variant="ghost"
                aria-label={tc('nextMonth')}
                onClick={() => {
                  const next = addMonths(viewMonth, 1);
                  setViewMonth(next);
                  setFocusedDate(formatLocalDate(startOfMonth(next)));
                }}
              >
                <ChevronRight size={16} strokeWidth={2} />
              </IconButton>
            </div>

            <div className="grid grid-cols-7 gap-1 mb-1">
              {weekdayNames(locale).map((weekday, index) => (
                <div
                  key={index}
                  className="text-center label text-ink-2 py-1"
                >
                  {weekday}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-1">
              {days.map((day) => {
                const dayStr = formatLocalDate(day);
                const inMonth = isSameMonth(day, viewMonth);
                const isToday = isSameDay(day, today);
                const isFocusableDay =
                  inMonth &&
                  (hasFocusedDayInView ? dayStr === focusedDate : dayStr === firstInMonthIso);

                const isSelectedSingle = mode === 'single' && value === dayStr;
                const isSelectedStart = mode === 'range' && startDate === dayStr;
                const isSelectedEnd = mode === 'range' && endDate === dayStr;
                const isSelected =
                  isSelectedSingle || isSelectedStart || isSelectedEnd;
                const isWithinRange =
                  mode === 'range' &&
                  startParsed !== null &&
                  endParsed !== null &&
                  day > startParsed &&
                  day < endParsed;

                return (
                  <button
                    key={dayStr}
                    type="button"
                    data-date={dayStr}
                    disabled={!inMonth}
                    tabIndex={isFocusableDay ? 0 : -1}
                    aria-label={new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: 'numeric', month: 'long', year: 'numeric' }).format(day)}
                    aria-pressed={isSelected}
                    onClick={() => handleDaySelect(day)}
                    onKeyDown={(event) => handleDayKeyDown(day, event)}
                    className={cn(
                      'h-8 flex items-center justify-center small tabular-nums transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-1',
                      !inMonth && 'text-ink-3 cursor-not-allowed',
                      inMonth &&
                        !isSelected &&
                        !isWithinRange &&
                        'rounded-control text-ink hover:bg-action-wash hover:text-action cursor-pointer',
                      isToday && !isSelected && 'underline underline-offset-2 text-action',
                      isWithinRange && 'bg-action-wash text-action rounded-none cursor-pointer',
                      isSelected && 'rounded-control bg-action text-action-ink cursor-pointer',
                    )}
                  >
                    {format(day, 'd')}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PresetButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'px-2.5 py-1.5 rounded-control small text-left whitespace-nowrap transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
        active
          ? 'bg-action text-action-ink'
          : 'text-ink-2 hover:bg-surface hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}
