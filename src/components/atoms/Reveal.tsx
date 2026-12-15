'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Opens and closes its space instead of appearing or vanishing at once (approved scenario: «nada
 * aparece ni desaparece de golpe»). The content stays while it closes, so nothing blinks; the
 * height only animates after a change the person made, never on the first paint.
 */
export function Reveal({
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
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  // Derived during render: the first paint never animates, any later open or close does.
  const [seen, setSeen] = useState({ open, touched: false });
  if (seen.open !== open) setSeen({ open, touched: true });
  const touched = seen.touched;

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(Math.round(el.getBoundingClientRect().height)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-testid={testId}
      data-motion={!touched ? 'none' : open ? 'enter' : 'collapse'}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      // Untouched, an open section takes its natural height: nothing waits for a measure to show.
      style={{ height: !open ? 0 : touched ? height : 'auto' }}
      className={cn(
        'overflow-hidden',
        className,
        touched && 'transition-[height] duration-250 ease-[var(--ease-standard)] motion-reduce:transition-none',
      )}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}
