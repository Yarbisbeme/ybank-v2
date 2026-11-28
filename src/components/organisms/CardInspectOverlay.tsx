'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { tiltFromPoint } from './card-inspect';
import { INSPECT_CLOSE_MS, type CardInspection } from './useCardInspect';

/** ISO/IEC 7810 card ratio, as .aspect-iso-card. */
const CARD_RATIO = 1.586;
/** Lifted card width: nearly the whole phone width, capped on larger screens. */
const LIFTED_WIDTH_RATIO = 0.92;
const LIFTED_MAX_WIDTH = 440;

/**
 * The lifted card: it travels from its place to the centre of the screen over a
 * dimmed backdrop, follows the finger in 3D, and travels back when released.
 */
export function CardInspectOverlay({
  inspection,
  renderCard,
}: {
  inspection: CardInspection;
  /** The same card, tilted towards the finger (normalised 0..1 position). */
  renderCard: (tiltPoint: { x: number; y: number }) => React.ReactNode;
}) {
  const [entered, setEntered] = useState(false);

  // One frame at the source position first, so the trip to the centre animates.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(vw * LIFTED_WIDTH_RATIO, LIFTED_MAX_WIDTH);
  const height = width / CARD_RATIO;
  const left = (vw - width) / 2;
  const top = (vh - height) / 2;

  const { sourceRect } = inspection;
  const atSource = `translate(${sourceRect.left - left}px, ${sourceRect.top - top}px) scale(${sourceRect.width / width})`;
  const lifted = entered && !inspection.closing;

  const tilt = tiltFromPoint(inspection.x, inspection.y, { left, top, width, height });

  return createPortal(
    <div
      data-card-inspect=""
      aria-hidden
      className="fixed inset-0"
      // Above sheets too: the editor's preview card lives inside one.
      style={{ zIndex: 'calc(var(--z-modal) + 1)' }}
    >
      <div
        className="absolute inset-0 bg-black/55 transition-opacity ease-out"
        style={{ opacity: lifted ? 1 : 0, transitionDuration: `${INSPECT_CLOSE_MS}ms` }}
      />
      <div
        className="absolute origin-top-left"
        style={{
          left,
          top,
          width,
          transform: lifted ? 'none' : atSource,
          transition: `transform ${INSPECT_CLOSE_MS}ms var(--ease-standard)`,
        }}
      >
        {renderCard(lifted ? { x: tilt.x, y: tilt.y } : { x: 0.5, y: 0.5 })}
      </div>
    </div>,
    document.body,
  );
}
