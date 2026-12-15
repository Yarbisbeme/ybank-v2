'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** How long a part takes to open (y2-row-expand) and to close (y2-row-collapse). */
export const EXPAND_MS = 240;
export const COLLAPSE_MS = 200;

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Opens its space when it starts showing and closes it before it goes, so nothing below jumps
 * (approved scenario: «nada aparece ni desaparece de golpe»). Unlike Reveal it clips nothing once
 * open: the class that hides the overflow only stays while the height moves, so a list that drops
 * down from a field inside (a category picker) is never cut. The first paint never animates, and
 * with «reducir movimiento» it shows and goes at once.
 */
export function Expand({
  open,
  testId,
  className,
  children,
}: {
  open: boolean;
  testId?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [state, setState] = useState<{ open: boolean; mounted: boolean; motion: 'none' | 'enter' | 'collapse' }>({
    open,
    mounted: open,
    motion: 'none',
  });
  // Derived during render: a change the person made starts the motion.
  if (state.open !== open) {
    const still = reducedMotion();
    setState(
      open
        ? { open, mounted: true, motion: still ? 'none' : 'enter' }
        : { open, mounted: !still, motion: still ? 'none' : 'collapse' },
    );
  }

  const { motion } = state;
  useEffect(() => {
    if (motion === 'none') return;
    const timer = window.setTimeout(
      () => setState((prev) => (prev.motion === 'collapse' ? { ...prev, mounted: false, motion: 'none' } : { ...prev, motion: 'none' })),
      motion === 'enter' ? EXPAND_MS : COLLAPSE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [motion]);

  if (!state.mounted) return null;
  return (
    <div
      data-testid={testId}
      data-motion={motion}
      aria-hidden={motion === 'collapse' || undefined}
      inert={motion === 'collapse' || undefined}
      className={cn(motion === 'enter' && 'y2-row-expand', motion === 'collapse' && 'y2-row-collapse', className)}
    >
      <div>{children}</div>
    </div>
  );
}
