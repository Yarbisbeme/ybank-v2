'use client';

import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { LedgerLens } from '@/lib/ledger-lens';
import { revealMovements, useLedgerLens } from '@/hooks/useLedgerLens';

export interface LedgerLensRowProps {
  lens: LedgerLens;
  /** What the row counts, in full ("Traspasos entre tus cuentas"). */
  label: string;
  /** Its short form for a narrow panel ("Traspasos"): shown instead of cutting the label. */
  shortLabel?: string;
  /** The figure, as text, for the row's accessible name. */
  valueText: string;
  /** Next to the label (an achievement badge, a chip). */
  extra?: React.ReactNode;
  /** The figure itself (it can animate a change). */
  children: React.ReactNode;
  testId: string;
  /** Which way the row's money went, when it says so (transfers): exposed for tests. */
  direction?: string;
  /** Extra classes for the row (e.g. shown only from tablet up). */
  className?: string;
}

/**
 * Cuentas, component 2b: a ledger row is a door to its movements. Its arrow always shows (Cuentas
 * critique point 3, 2026-12-21): hidden, it still took its room and left the figure short of the
 * column's right edge, out of line with the rows above. Tapping it filters Movimientos to
 * that kind this month; the marked row looks like the card in focus. It never changes height: the
 * label does not wrap (a narrow panel shows the short form) and the background lives in the
 * panel's 10 px gutter, so it breathes around the text instead of being cut flush to it.
 */
export function LedgerLensRow({ lens, label, shortLabel, valueText, extra, children, testId, direction, className }: LedgerLensRowProps) {
  const t = useTranslations('accounts.ledger');
  const { lens: active, toggleLens } = useLedgerLens();
  const pressed = active === lens;

  return (
    <button
      type="button"
      data-testid={testId}
      data-lens={lens}
      data-direction={direction}
      aria-pressed={pressed}
      aria-label={t(pressed ? 'lensOff' : 'lensOn', { label, value: valueText })}
      onClick={() => {
        toggleLens(lens);
        if (!pressed) revealMovements();
      }}
      className={cn(
        'group -mx-2.5 grid min-h-8 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-control px-2.5 py-1 text-left',
        'cursor-pointer transition-colors duration-150 hover:bg-ink/4 aria-pressed:bg-ink/7',
        'focus-visible:outline-2 focus-visible:outline-action focus-visible:-outline-offset-2',
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap small text-ink-2 group-aria-pressed:text-ink">
        {shortLabel ? (
          <>
            <span className="@max-[300px]:hidden">{label}</span>
            <span className="hidden @max-[300px]:inline">{shortLabel}</span>
          </>
        ) : (
          label
        )}
        {extra}
      </span>
      <span className="flex items-center gap-1.5">
        {children}
        <ChevronRight
          size={14}
          strokeWidth={2}
          aria-hidden
          data-testid="ledger-row-chevron"
          className="text-ink-2 opacity-60 transition-opacity duration-150 group-hover:opacity-100 group-aria-pressed:opacity-100 group-focus-visible:opacity-100"
        />
      </span>
    </button>
  );
}
