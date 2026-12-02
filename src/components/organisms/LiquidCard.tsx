'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { createLiquidRun, liquidClipPath, type LiquidMaterial, type LiquidMoment } from '@/lib/card-liquid';
import { cn } from '@/lib/utils';

export interface LiquidCardProps {
  /** Whether the card has its colour. Changing it fills or empties the card. */
  awake: boolean;
  material: LiquidMaterial;
  /** A card that has just been created fills as it appears; any other is simply shown as it is. */
  fillOnMount?: boolean;
  /** The card (YCard). It is drawn again on top, cut to the shape of the liquid, only while it moves. */
  children: ReactNode;
  className?: string;
}

const COVERED = 'inset(0)';
const UNCOVERED = 'inset(100% 0 0 0)';

/**
 * A card that fills with its own colour like a liquid, and empties when that is undone
 * (src/lib/card-liquid.ts). It moves only when `awake` changes while the person is looking; with
 * reduced motion it just changes. At rest there is one card and nothing running.
 */
export function LiquidCard({ awake, material, fillOnMount = false, children, className }: LiquidCardProps) {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [shown, setShown] = useState(fillOnMount ? !awake : awake);
  // 'settling': the colour has arrived and the card underneath catches up, hidden by the top copy.
  const [phase, setPhase] = useState<'still' | 'moving' | 'settling'>('still');

  if (shown !== awake) {
    setShown(awake);
    setPhase(reduceMotion ? 'still' : 'moving');
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const frontRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const momentRef = useRef<LiquidMoment | undefined>(undefined);

  useLayoutEffect(() => {
    if (phase !== 'moving') return;
    const before = momentRef.current;
    const run = createLiquidRun(before?.run.material ?? material, awake ? 'full' : 'empty', before);

    const draw = (t: number) => {
      const root = rootRef.current;
      const front = frontRef.current;
      const back = backRef.current;
      if (!root || !front || !back) return;
      momentRef.current = { run, t };
      front.style.clipPath = liquidClipPath(run, t, root.clientWidth, root.clientHeight, 'front');
      back.style.clipPath = liquidClipPath(run, t, root.clientWidth, root.clientHeight, 'back');
    };

    let frame = 0;
    let t = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      // A busy moment (the accounts reloading) delays the liquid instead of making it skip ahead.
      t += Math.min(0.05, (now - (last ?? now)) / 1000);
      last = now;
      if (t < run.duration) {
        draw(t);
        frame = requestAnimationFrame(tick);
        return;
      }
      if (awake) {
        // Stays as the moment to go on from if it is undone once full.
        momentRef.current = { run, t: run.duration };
        if (frontRef.current) frontRef.current.style.clipPath = COVERED;
        if (backRef.current) backRef.current.style.clipPath = UNCOVERED;
        setPhase('settling');
      } else {
        momentRef.current = undefined;
        setPhase('still');
      }
    };
    draw(0); // before the first paint, so the copies never flash whole
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase, awake, material]);

  useLayoutEffect(() => {
    if (phase !== 'settling') return;
    const timer = setTimeout(() => setPhase('still'), 280); // --duration-base, and a little more
    return () => clearTimeout(timer);
  }, [phase]);

  const dormant = phase === 'moving' || !awake;

  return (
    <div ref={rootRef} className={cn('relative', className)} data-liquid={phase} data-material={material} data-awake={awake}>
      {/* The sleeping card is see-through: this keeps the card behind it in the stack from showing. */}
      {dormant ? <div aria-hidden="true" className="absolute inset-0 rounded-card bg-surface" /> : null}
      <div
        className={cn('y2-card-dormancy relative', phase !== 'still' && 'pointer-events-none')}
        data-dormant={dormant}
        data-settling={phase === 'settling'}
      >
        {children}
      </div>
      {phase === 'still' ? null : (
        <>
          <div ref={backRef} inert aria-hidden="true" className="y2-liquid-copy opacity-50">
            <div>{children}</div>
          </div>
          <div ref={frontRef} inert aria-hidden="true" className="y2-liquid-copy">
            <div>{children}</div>
          </div>
        </>
      )}
    </div>
  );
}
