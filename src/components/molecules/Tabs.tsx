'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { hasHorizontalOverflow } from './tabs-overflow';

export interface TabOption<T extends string> {
  value: T;
  label: string;
  /** Compact label used on <sm viewports to reduce horizontal overflow. */
  mobileLabel?: string;
  icon?: React.ReactNode;
  /** Small count after the label, e.g. unread notes; carry its own accessible text. */
  badge?: React.ReactNode;
  disabled?: boolean;
}

export interface TabsProps<T extends string> {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
  idPrefix?: string;
  /** Extends the scrollable rail to viewport edges inside px-5 mobile containers. */
  fullBleedMobile?: boolean;
  className?: string;
}

/** Accessible underline tablist with sliding ink indicator matching YBank 2.0 motion. */
export function Tabs<T extends string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
  idPrefix = 'ybank-tab',
  fullBleedMobile = false,
  className,
}: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const shownValueRef = useRef(value);
  const [hasRightOverflow, setHasRightOverflow] = useState(false);

  const syncOverflow = useCallback(() => {
    const listEl = listRef.current;
    if (!listEl) {
      return;
    }
    setHasRightOverflow(
      hasHorizontalOverflow(
        listEl.scrollLeft,
        listEl.clientWidth,
        listEl.scrollWidth,
      ),
    );
  }, []);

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
    const frameId = requestAnimationFrame(syncOverflow);

    const listEl = listRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frameId);
    }

    const observer = new ResizeObserver(() => {
      syncIndicator();
      syncOverflow();
    });
    observer.observe(listEl);
    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [options, syncOverflow, value]);

  useEffect(() => {
    // Only when the person goes to another tab: the options also change when a counter does, and
    // that must not drag the page up to the tabs while they read something further down.
    if (shownValueRef.current === value) return;
    shownValueRef.current = value;
    const activeIdx = options.findIndex((opt) => opt.value === value);
    const activeBtn = activeIdx >= 0 ? tabRefs.current[activeIdx] : null;
    if (!activeBtn || typeof activeBtn.scrollIntoView !== 'function') {
      return;
    }
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    activeBtn.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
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
      className={cn(
        'relative border-b border-line',
        fullBleedMobile && '-mx-5 md:mx-0',
        className,
      )}
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label={ariaLabel}
        onScroll={syncOverflow}
        className={cn(
          'relative flex items-center gap-1 overflow-x-auto y2-rail-hidden',
          fullBleedMobile && 'px-5 md:px-0',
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
              data-testid={`tab-${opt.value}`}
              aria-selected={isActive}
              aria-controls={`${idPrefix}-panel-${opt.value}`}
              disabled={isDisabled}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => handleKeyDown(e, index)}
              className={cn(
                'relative shrink-0 inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2.5 small font-sans whitespace-nowrap rounded-t-control transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-action focus-visible:outline-offset-2',
                isActive
                  ? 'font-semibold text-ink'
                  : 'font-medium text-ink-2 hover:bg-surface-sunk hover:text-ink',
                isDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
              )}
            >
              {opt.icon ? (
                <span className="shrink-0 inline-flex">{opt.icon}</span>
              ) : null}
              {opt.mobileLabel ? (
                <>
                  <span className="sm:hidden">{opt.mobileLabel}</span>
                  <span className="hidden sm:inline">{opt.label}</span>
                </>
              ) : (
                <span>{opt.label}</span>
              )}
              {opt.badge ? <span className="shrink-0 inline-flex">{opt.badge}</span> : null}
            </button>
          );
        })}

        <span
          ref={indicatorRef}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-ink transition-all duration-200"
        />
      </div>

      {hasRightOverflow ? (
        <span
          aria-hidden="true"
          className="pointer-events-none md:hidden absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-canvas to-transparent"
        />
      ) : null}
    </div>
  );
}
