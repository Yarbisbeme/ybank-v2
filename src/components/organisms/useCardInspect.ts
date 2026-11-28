'use client';

import { useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  INSPECT_HOLD_MS,
  initialInspect,
  reduceInspect,
  type InspectEvent,
  type InspectState,
} from './card-inspect';

/** What the overlay needs while (and just after) a card is being inspected. */
export interface CardInspection {
  /** Where the card was on screen when it lifted: it travels from and back to here. */
  sourceRect: DOMRect;
  /** Finger position, in viewport coordinates. */
  x: number;
  y: number;
  /** Released: the overlay plays the way back, then unmounts. */
  closing: boolean;
}

/** How long the overlay takes to send the card back after release. */
export const INSPECT_CLOSE_MS = 240;

/**
 * Wires the inspect gesture (card-inspect.ts) to a card's root element. Returns
 * the handlers to spread on it and the current inspection for the overlay.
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
    const wasInspecting = stateRef.current.phase === 'inspecting';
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
    if (next.phase === 'inspecting') {
      const rect = rootRef.current?.getBoundingClientRect();
      setInspection((prev) =>
        prev && !prev.closing
          ? { ...prev, x: next.x, y: next.y }
          : rect
            ? { sourceRect: rect, x: next.x, y: next.y, closing: false }
            : null,
      );
    } else if (wasInspecting) {
      setInspection((prev) => (prev ? { ...prev, closing: true } : null));
      window.setTimeout(() => setInspection(null), INSPECT_CLOSE_MS);
    }
    return next;
  };

  const clearHold = () => {
    window.clearTimeout(holdTimer.current);
    holdTimer.current = undefined;
  };

  // Scroll must stop while inspecting. touch-action is decided when the finger
  // lands, so the only way to stop a pan mid-gesture is a non-passive touchmove.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) {
      return;
    }
    const blockScroll = (event: TouchEvent) => {
      if (stateRef.current.phase === 'inspecting') {
        event.preventDefault();
      }
    };
    root.addEventListener('touchmove', blockScroll, { passive: false });
    return () => root.removeEventListener('touchmove', blockScroll);
  }, [enabled]);

  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  const handlers = enabled
    ? {
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
          const next = dispatch({
            type: 'down',
            x: event.clientX,
            y: event.clientY,
            pointerType: event.pointerType,
            reducedMotion: reduceMotion,
          });
          if (next.phase !== 'pressing') {
            return;
          }
          pointerId.current = event.pointerId;
          clearHold();
          holdTimer.current = window.setTimeout(() => {
            const held = dispatch({ type: 'hold' });
            if (held.phase === 'inspecting' && pointerId.current !== null) {
              // Keep receiving the finger even when it leaves the card.
              rootRef.current?.setPointerCapture?.(pointerId.current);
            }
          }, INSPECT_HOLD_MS);
        },
        onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
          if (stateRef.current.phase === 'idle') {
            return;
          }
          const inspecting = stateRef.current.phase === 'inspecting';
          const next = dispatch({ type: 'move', x: event.clientX, y: event.clientY });
          if (next.phase === 'idle') {
            clearHold(); // it became a swipe
          }
          if (inspecting) {
            // The stack around the card must not read this as a swipe.
            event.stopPropagation();
          }
        },
        onPointerUp: () => {
          clearHold();
          dispatch({ type: 'up' });
        },
        onPointerCancel: () => {
          clearHold();
          dispatch({ type: 'cancel' });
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
