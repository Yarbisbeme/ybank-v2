'use client';

import { useRef } from 'react';
import { cn } from '@/lib/utils';
import { TOUCH_AREA_Y } from '@/components/atoms';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  /** Stable id for E2E (`data-testid` on this option's button). */
  testId?: string;
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
  size?: 'sm' | 'md';
  tone?: 'ink' | 'surface';
  fullWidth?: boolean;
  className?: string;
  'data-testid'?: string;
}

/** Accessible segmented radiogroup. Tapped many times a day: it only fades. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
  size = 'md',
  tone = 'ink',
  fullWidth = false,
  className,
  'data-testid': testId,
}: SegmentedProps<T>) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) => {
    const enabledIndices = options
      .map((opt, idx) => (!opt.disabled ? idx : -1))
      .filter((idx) => idx !== -1);

    if (enabledIndices.length === 0) {
      return;
    }

    const pos = enabledIndices.indexOf(currentIndex);
    let nextIndex: number | undefined;

    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex =
        enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === 'Home') {
      nextIndex = enabledIndices[0];
    } else if (event.key === 'End') {
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIndex !== undefined) {
      event.preventDefault();
      buttonRefs.current[nextIndex]?.focus();
      onChange(options[nextIndex].value);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-testid={testId}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-control bg-surface-sunk p-0.5',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {options.map((opt, index) => {
        const isActive = opt.value === value;
        const isDisabled = Boolean(opt.disabled);

        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="radio"
            data-value={opt.value}
            data-testid={opt.testId}
            aria-checked={isActive}
            disabled={isDisabled}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              'relative inline-flex items-center justify-center rounded-chip font-sans whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              TOUCH_AREA_Y,
              size === 'sm' ? 'h-7 px-2.5 label' : 'h-8 px-3 small',
              fullWidth && 'flex-1',
              isActive
                ? tone === 'surface'
                  ? 'bg-surface text-ink border border-line font-semibold'
                  : 'bg-ink text-canvas'
                : 'border border-transparent text-ink-2 hover:text-ink',
              isDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
            )
      }
          >
  <span className="inline-flex items-center gap-1.5">
    {opt.icon ? <span className="shrink-0 inline-flex">{opt.icon}</span> : null}
    <span>{opt.label}</span>
  </span>
          </button >
        );
})}
    </div >
  );
}
