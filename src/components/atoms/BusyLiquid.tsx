'use client';

import { useEffect, useRef } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { restingSurface, surfaceClipPath } from '@/lib/card-liquid';

/**
 * Liquid swaying in whatever is busy (a button saving), in its text colour. It stays at the same
 * height: the app does not know how much is left, so it must not look like progress. With reduced
 * motion the words are enough.
 */
export function BusyLiquid() {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (reduceMotion) return;
    let frame = 0;
    const started = performance.now();
    const draw = (now: number) => {
      const el = ref.current;
      if (el) {
        const { clientWidth: W, clientHeight: H } = el;
        el.style.clipPath = surfaceClipPath(restingSurface(Math.max(0, now - started) / 1000, W, H), W, H);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [reduceMotion]);

  return reduceMotion ? null : <span ref={ref} aria-hidden="true" className="y2-busy-liquid" />;
}
