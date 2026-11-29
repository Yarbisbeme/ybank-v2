'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { approachTilt, type TiltPoint } from './card-inspect';
import { INSPECT_TRAVEL_MS, type CardInspection } from './useCardInspect';

/** ISO/IEC 7810 card ratio, as .aspect-iso-card. */
const CARD_RATIO = 1.586;
/** Lifted card width: nearly the whole phone width, capped on larger screens. */
const LIFTED_WIDTH_RATIO = 0.92;
const LIFTED_MAX_WIDTH = 440;
const FLAT: TiltPoint = { x: 0.5, y: 0.5 };

/**
 * The lifted card. It is laid out at the original card's size and only scaled
 * up, so every label and margin grows in proportion (laying it out wider would
 * keep text sizes and change the composition). The browser re-rasterises it at
 * the final scale once the trip ends, so it stays sharp.
 *
 * The finger sets a target tilt; the card catches up frame by frame
 * (approachTilt), so it turns continuously instead of jumping with each touch
 * event.
 */
export function CardInspectOverlay({
  inspection,
  renderCard,
}: {
  inspection: CardInspection;
  /** The same card, tilted towards this normalised point. */
  renderCard: (tilt: TiltPoint) => React.ReactNode;
}) {
  const [entered, setEntered] = useState(false);
  const [shown, setShown] = useState<TiltPoint>(FLAT);
  const shownRef = useRef<TiltPoint>(FLAT);

  // One frame at the source position first, so the trip to the centre animates.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const { sourceRect, tilt, closing } = inspection;
  const lifted = entered && !closing;
  const targetX = lifted ? tilt.x : FLAT.x;
  const targetY = lifted ? tilt.y : FLAT.y;

  // Ease the shown tilt towards the target until it gets there.
  useEffect(() => {
    const target = { x: targetX, y: targetY };
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = approachTilt(shownRef.current, target, now - last);
      last = now;
      shownRef.current = next;
      setShown(next);
      if (next.x !== target.x || next.y !== target.y) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [targetX, targetY]);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const liftedWidth = Math.min(vw * LIFTED_WIDTH_RATIO, LIFTED_MAX_WIDTH);
  const scale = liftedWidth / sourceRect.width;
  const liftedLeft = (vw - liftedWidth) / 2;
  const liftedTop = (vh - liftedWidth / CARD_RATIO) / 2;

  return createPortal(
    <div
      // State and tilt are exposed for the E2E scenarios (open vs travelling back).
      data-card-inspect={closing ? 'closing' : 'open'}
      data-tilt={`${tilt.x.toFixed(2)},${tilt.y.toFixed(2)}`}
      data-shown-tilt={`${shown.x.toFixed(2)},${shown.y.toFixed(2)}`}
      aria-hidden
      className="fixed inset-0 touch-none select-none"
      // Above sheets too: the editor's preview card lives inside one.
      style={{ zIndex: 'calc(var(--z-modal) + 1)' }}
    >
      <div
        className="absolute inset-0 bg-black/55 transition-opacity ease-out"
        style={{ opacity: lifted ? 1 : 0, transitionDuration: `${INSPECT_TRAVEL_MS}ms` }}
      />
      <div
        // The copy looks exactly like the card (star included) but nothing on it
        // is pressable: every touch goes to the gesture.
        className="pointer-events-none absolute origin-top-left"
        style={{
          left: sourceRect.left,
          top: sourceRect.top,
          width: sourceRect.width,
          transform: lifted
            ? `translate(${liftedLeft - sourceRect.left}px, ${liftedTop - sourceRect.top}px) scale(${scale})`
            : 'none',
          transition: `transform ${INSPECT_TRAVEL_MS}ms var(--ease-standard)`,
        }}
      >
        {renderCard(shown)}
      </div>
    </div>,
    document.body,
  );
}
