'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';
import { CardShapeLayer, DARK_INK_SHAPE_SCALE, SHAPE_OPACITY } from './YCard';
import {
  getCardBackgroundStyle,
  getCardInkHex,
  getCardSurfaceTone,
  getCardTextureStyle,
  type CardBase,
  type CardFinish,
  type CardShape,
} from './y-card';

/** The size YCard draws its pattern at; the thumb paints the same drawing and scales it down. */
const CARD_W = 342;
const CARD_H = 216;
/** Thumb width in px: as wide as the profile photo on phones, so both share one left edge. */
export const CARD_THUMB_WIDTH = 56;

export interface CardThumbProps {
  color: string | null | undefined;
  base: CardBase;
  finish: CardFinish;
  secondaryColor?: string | null;
  shape: CardShape;
  shapeIntensity: 0 | 1 | 2;
  className?: string;
}

/**
 * A small copy of the card itself (Ajustes, second phone round, 2026-12-22): the card's own surface
 * and its own pattern drawn at card size and scaled down whole, with the two marks every card face
 * has, the bank line on top and the number line below. The 22 × 15 movement mark scaled up to this
 * size turned its pattern into one big pale block that read as an image that did not load.
 */
export function CardThumb({
  color,
  base,
  finish,
  secondaryColor = null,
  shape,
  shapeIntensity,
  className,
}: CardThumbProps) {
  const patternId = useId();
  const tone = getCardSurfaceTone({ base, color, secondaryColor, finish });
  const ink = getCardInkHex(color, finish, base, secondaryColor);
  const texture = getCardTextureStyle(finish);
  const scale = CARD_THUMB_WIDTH / CARD_W;

  return (
    <span
      aria-hidden="true"
      data-testid="card-thumb"
      data-shape={shape}
      style={getCardBackgroundStyle({ base, color, secondaryColor, finish })}
      className={cn(
        'relative block w-14 aspect-iso-card shrink-0 overflow-hidden rounded-[5px] shadow-card-flat',
        className,
      )}
    >
      <span
        className="absolute left-0 top-0 block origin-top-left"
        style={{ width: CARD_W, height: CARD_H, transform: `scale(${scale})` }}
      >
        {shape !== 'none' ? (
          <CardShapeLayer
            patternId={patternId}
            shape={shape}
            opacity={SHAPE_OPACITY[shapeIntensity] * (tone === 'dark' ? DARK_INK_SHAPE_SCALE : 1)}
            inkColor={ink}
          />
        ) : null}
        {texture ? <span className="absolute inset-0 block" style={texture} /> : null}
        <span
          data-testid="card-thumb-bank"
          className="absolute left-5 top-5 block h-4 w-20 rounded-full"
          style={{ backgroundColor: ink, opacity: 0.8 }}
        />
        <span
          data-testid="card-thumb-number"
          className="absolute bottom-5 left-5 block h-3 w-32 rounded-full"
          style={{ backgroundColor: ink, opacity: 0.55 }}
        />
      </span>
    </span>
  );
}
