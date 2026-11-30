'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

export interface ChangedValueProps {
  /** The figure being shown; the animation runs when it changes, never on the first render. */
  value: number | string | null;
  children: React.ReactNode;
  className?: string;
}

/**
 * Wraps a figure that can change because of something the user did (a payment lowers what is
 * left). Animates the change, never the presence: nothing moves on load or on a refetch that
 * returns the same value.
 */
export function ChangedValue({ value, children, className }: ChangedValueProps) {
  const [seen, setSeen] = useState({ value, changes: 0 });
  // Derived during render (React's "adjust state on prop change"): no effect, no extra paint.
  if (seen.value !== value) {
    setSeen({ value, changes: seen.changes + 1 });
  }
  const changed = seen.changes > 0;
  return (
    <span
      // A new key restarts the animation on every change.
      key={seen.changes}
      data-changed={changed ? '' : undefined}
      className={cn('inline-block', changed && 'y2-value-change', className)}
    >
      {children}
    </span>
  );
}
