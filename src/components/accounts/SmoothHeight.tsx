'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { shouldAnimateHeight } from '@/lib/smooth-height';

/**
 * Follows its content's height and, when the person switched account (`changeKey`), animates the
 * change instead of jumping. Used on mobile for the panel under the stack.
 */
export function SmoothHeight({
  changeKey,
  children,
  className,
}: {
  changeKey: string | null;
  children: React.ReactNode;
  className?: string;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const firstMeasure = useRef(true);
  const changedAt = useRef<number | null>(null);
  const lastKey = useRef(changeKey);
  const [height, setHeight] = useState<number | null>(null);
  const [animate, setAnimate] = useState(false);

  // Layout effect: the switch is noted before the browser measures the new height.
  useLayoutEffect(() => {
    if (lastKey.current !== changeKey) {
      lastKey.current = changeKey;
      changedAt.current = Date.now();
    }
  }, [changeKey]);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const next = Math.round(el.getBoundingClientRect().height);
      setAnimate(
        shouldAnimateHeight({ firstMeasure: firstMeasure.current, changedAt: changedAt.current, now: Date.now() }),
      );
      firstMeasure.current = false;
      setHeight(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-testid="smooth-height"
      data-animating={animate ? '' : undefined}
      style={height === null ? undefined : { height }}
      className={cn(
        'overflow-hidden',
        animate && 'transition-[height] duration-250 ease-out motion-reduce:transition-none',
        className,
      )}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}
