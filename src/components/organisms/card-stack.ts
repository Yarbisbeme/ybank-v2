/**
 * How far a finger may slide sideways and still count as a tap on the card. Fingers drift a few
 * pixels while tapping, and phones themselves allow about 8 to 10 before they call it a drag; a
 * smaller allowance here made those taps do nothing, so the card needed a second try to open.
 */
export const STACK_TAP_SLOP_PX = 10;

/** True once a press has slid far enough sideways to be a swipe of the stack, not a tap. */
export function isStackDrag(deltaX: number): boolean {
  return Math.abs(deltaX) > STACK_TAP_SLOP_PX;
}

/** Travel, in CSS px, after which a touch on the stack is read as either sideways or vertical. */
export const STACK_AXIS_LOCK_PX = 4;

/**
 * Which way a touch on the stack is going once it has travelled far enough: 'x' for a swipe of the
 * cards, 'y' for a scroll of the page, or null while it is still too short to tell.
 */
export function stackGestureAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) < STACK_AXIS_LOCK_PX) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

export interface CardStackFrame {
  x: number;
  scale: number;
  rot: number;
  zIndex: number;
  opacity: number;
  dim: number;
}

/** Computes the target geometric slot for a card offset relative to center. */
export function calculateCardSlot(delta: number, width: number): CardStackFrame {
  const absDelta = Math.abs(delta);
  const sign = delta < 0 ? -1 : 1;
  const x =
    absDelta === 0
      ? 0
      : sign * (absDelta === 1 ? 0.34 : absDelta === 2 ? 0.56 : 0.66) * width;
  const scale =
    absDelta === 0 ? 1 : absDelta === 1 ? 0.84 : absDelta === 2 ? 0.7 : 0.6;
  // Cards behind stand straight (owner, 2026-12-19): the tilt read as a toy pile, not a wallet.
  const rot = 0;

  return {
    x,
    scale,
    rot,
    zIndex: 20 - absDelta,
    opacity: absDelta > 2 ? 0 : 1,
    dim: absDelta === 0 ? 0 : absDelta === 1 ? 0.28 : 0.45,
  };
}

/** Normalizes pointer drag distance and applies 0.25x rubber-band damping past deck bounds. */
export function computeLiveDragOffset(
  deltaX: number,
  cardWidth: number,
  activeIndex: number,
  totalCount: number,
): number {
  if (deltaX === 0 || cardWidth <= 0) {
    return 0;
  }
  const rawOffset = deltaX / (cardWidth * 0.9);
  const pastStart = activeIndex === 0 && deltaX > 0;
  const pastEnd = activeIndex >= totalCount - 1 && deltaX < 0;
  return pastStart || pastEnd ? rawOffset * 0.25 : rawOffset;
}

/** Computes interpolated position, scale, rotation, opacity, and shade for a card during rest or drag. */
export function computeCardFrame(
  cardIndex: number,
  activeIndex: number,
  liveOffset: number,
  cardWidth: number,
): CardStackFrame {
  // Positive liveOffset keeps cards tracking the pointer direction continuously (left drag -> negative x).
  const delta = cardIndex - activeIndex + liveOffset;
  const roundedDelta = Math.round(delta);
  const slot1 = calculateCardSlot(roundedDelta, cardWidth);
  const nextStep = roundedDelta + (delta > roundedDelta ? 1 : -1);
  const slot2 = calculateCardSlot(nextStep, cardWidth);
  const fraction = Math.abs(delta - roundedDelta);

  return {
    x: slot1.x + (slot2.x - slot1.x) * fraction,
    scale: slot1.scale + (slot2.scale - slot1.scale) * fraction,
    rot: slot1.rot + (slot2.rot - slot1.rot) * fraction,
    zIndex: slot1.zIndex,
    opacity: slot1.opacity + (slot2.opacity - slot1.opacity) * fraction,
    dim: slot1.dim + (slot2.dim - slot1.dim) * fraction,
  };
}

/**
 * Most position dots the stack shows at once. One dot per account turned 52 accounts into a ruler
 * about 620 px wide that pushed the arrows off a phone screen (audit C2, I4); past this many the
 * strip shows a window of dots that slides with the front card.
 */
export const STACK_DOT_WINDOW = 7;

/** The accounts whose dots are on screen, first and last included. */
export interface StackDotWindow {
  start: number;
  end: number;
}

/**
 * Which dots are on screen: up to STACK_DOT_WINDOW, centred on the front card where they can be and
 * held against the first or the last account otherwise, so the front dot is always among them.
 */
export function stackDotWindow(total: number, active: number, size = STACK_DOT_WINDOW): StackDotWindow {
  if (total <= size) return { start: 0, end: Math.max(0, total - 1) };
  const half = Math.floor(size / 2);
  const start = Math.min(Math.max(0, active - half), total - size);
  return { start, end: start + size - 1 };
}

/**
 * How big a dot is drawn. Dots at an edge of the window shrink when more accounts lie past that
 * edge, so the strip says "there is more this way" without a count; off-window dots are 0.
 */
export function stackDotScale(index: number, window: StackDotWindow, total: number): number {
  if (index < window.start || index > window.end) return 0;
  const moreBefore = window.start > 0;
  const moreAfter = window.end < total - 1;
  if ((moreBefore && index === window.start) || (moreAfter && index === window.end)) return 0.5;
  if ((moreBefore && index === window.start + 1) || (moreAfter && index === window.end - 1)) return 0.75;
  return 1;
}
