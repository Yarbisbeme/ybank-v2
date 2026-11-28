'use client';

import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  INSPECT_HOLD_MS,
  initialInspect,
  reduceInspect,
  type InspectEvent,
  type InspectState,
  type TiltPoint,
} from './card-inspect';

/** What the overlay needs while (and just after) a card is being inspected. */
export interface CardInspection {
  /** Where the card was on screen when it lifted: it travels from and back to here. */
  sourceRect: DOMRect;
  tilt: TiltPoint;
  /** Closed: the overlay plays the way back, then unmounts. */
  closing: boolean;
}

/** How long the card takes to travel to the centre and back. */
export const INSPECT_TRAVEL_MS = 260;

/**
 * Wires the inspect gesture (card-inspect.ts) to a card's root element. Returns
 * the handlers to spread on it and the current inspection for the overlay. The
 * overlay is a portal inside the card, so its touches arrive here too.
 */
export function useCardInspect(enabled: boolean) {
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const rootRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<InspectState>(initialInspect);
  const holdTimer = useRef<number | undefined>(undefined);
  const pointerId = useRef<number | null>(null);
  const swallowClick = useRef(false);
  const [inspection, setInspection] = useState<CardInspection | null>(null);

  const dispatch = (event: InspectEvent) => {
    const wasOpen = stateRef.current.phase === 'open';
    const result = reduceInspect(stateRef.current, event);
    stateRef.current = result.state;

    if (result.vibrate) {
      navigator.vibrate?.(10);
    }
    if (result.swallowClick) {
      swallowClick.current = true;
      // Only the click produced by this release; never a later, real one.
      window.setTimeout(() => {
        swallowClick.current = false;
      }, 500);
    }

    const next = result.state;
    if (next.phase === 'open') {
      const rect = rootRef.current?.getBoundingClientRect();
      setInspection((prev) =>
        prev && !prev.closing
          ? { ...prev, tilt: next.tilt }
          : rect
            ? { sourceRect: rect, tilt: next.tilt, closing: false }
            : null,
      );
    } else if (wasOpen) {
      setInspection((prev) => (prev ? { ...prev, closing: true } : null));
      window.setTimeout(() => setInspection(null), INSPECT_TRAVEL_MS);
    }
    return next;
  };

  const clearHold = () => {
    window.clearTimeout(holdTimer.current);
    holdTimer.current = undefined;
  };

  // Scroll must stop while the finger that lifts the card is still down.
  // touch-action is decided when the finger lands, so a pan can only be stopped
  // mid-gesture by a non-passive touchmove. (Later touches land on the overlay,
  // which has touch-action: none.)
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) {
      return;
    }
    const blockScroll = (event: TouchEvent) => {
      if (stateRef.current.phase === 'open') {
        event.preventDefault();
      }
    };
    root.addEventListener('touchmove', blockScroll, { passive: false });
    return () => root.removeEventListener('touchmove', blockScroll);
  }, [enabled]);

  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  /** While the card is up, its touches are the overlay's alone, not the stack's below. */
  const isolateWhileOpen = (event: React.SyntheticEvent, wasOpen: boolean) => {
    if (wasOpen || stateRef.current.phase === 'open') {
      event.stopPropagation();
    }
  };

  const handlers = enabled
    ? {
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
          const wasOpen = stateRef.current.phase === 'open';
          const next = dispatch({
            type: 'down',
            x: event.clientX,
            y: event.clientY,
            pointerType: event.pointerType,
            reducedMotion: reduceMotion,
          });
          isolateWhileOpen(event, wasOpen);
          if (next.phase !== 'pressing') {
            return;
          }
          pointerId.current = event.pointerId;
          clearHold();
          holdTimer.current = window.setTimeout(() => {
            const held = dispatch({ type: 'hold' });
            if (held.phase === 'open' && pointerId.current !== null) {
              // Keep receiving the lifting finger even when it leaves the card.
              rootRef.current?.setPointerCapture?.(pointerId.current);
            }
          }, INSPECT_HOLD_MS);
        },
        onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
          if (stateRef.current.phase === 'idle') {
            return;
          }
          const wasOpen = stateRef.current.phase === 'open';
          const next = dispatch({ type: 'move', x: event.clientX, y: event.clientY });
          if (next.phase === 'idle') {
            clearHold(); // it became a swipe of the stack
          }
          isolateWhileOpen(event, wasOpen);
        },
        onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
          const wasOpen = stateRef.current.phase === 'open';
          clearHold();
          dispatch({ type: 'up' });
          isolateWhileOpen(event, wasOpen);
        },
        onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => {
          const wasOpen = stateRef.current.phase === 'open';
          clearHold();
          dispatch({ type: 'cancel' });
          isolateWhileOpen(event, wasOpen);
        },
        onClickCapture: (event: React.MouseEvent) => {
          if (swallowClick.current) {
            swallowClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }
        },
        // A long press would otherwise open the system menu (save image, select…).
        onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
      }
    : {};

  return { rootRef, handlers, inspection };
}
