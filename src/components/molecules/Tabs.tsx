'use client';

import { useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

export interface TabOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface TabsProps<T extends string> {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
  idPrefix?: string;
  className?: string;
}

/** Accessible underline tablist with sliding ink indicator matching YBank 2.0 motion. */
export function Tabs<T extends string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
  idPrefix = 'ybank-tab',
  className,
}: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const indicatorRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const syncIndicator = () => {
      const activeIdx = options.findIndex((opt) => opt.value === value);
      const activeBtn = activeIdx >= 0 ? tabRefs.current[activeIdx] : null;
      const indicator = indicatorRef.current;
      if (!activeBtn || !indicator) {
        return;
      }
      indicator.style.width = `${activeBtn.offsetWidth}px`;
      indicator.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
    };

    syncIndicator();

    const listEl = listRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(syncIndicator);
    observer.observe(listEl);
    return () => observer.disconnect();
  }, [options, value]);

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

    if (event.key === 'ArrowRight') {
      nextIndex = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (event.key === 'ArrowLeft') {
      nextIndex =
        enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (event.key === 'Home') {
      nextIndex = enabledIndices[0];
    } else if (event.key === 'End') {
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIndex !== undefined) {
      event.preventDefault();
      tabRefs.current[nextIndex]?.focus();
      onChange(options[nextIndex].value);
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'relative flex items-center gap-1 border-b border-line overflow-x-auto y2-rail-hidden',
        className,
      )}
    >
      {options.map((opt, index) => {
        const isActive = opt.value === value;
        const isDisabled = Boolean(opt.disabled);

        return (
          <button
            key={opt.value}
            id={`${idPrefix}-${opt.value}`}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={`${idPrefix}-panel-${opt.value}`}
            disabled={isDisabled}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              'relative inline-flex items-center gap-1.5 px-3.5 py-2.5 small font-sans whitespace-nowrap rounded-t-control transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
              isActive
                ? 'font-semibold text-ink'
                : 'font-medium text-ink-2 hover:bg-surface-sunk hover:text-ink',
              isDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
            )}
          >
            {opt.icon ? (
              <span className="shrink-0 inline-flex">{opt.icon}</span>
            ) : null}
            <span>{opt.label}</span>
          </button>
        );
      })}

      <span
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-ink transition-all duration-200"
      />
    </div>
  );
}
