/**
 * Horizontal swipe between the Ajustes sections on phones. The decision is kept apart from the
 * touch handling so it can be tested without a browser.
 */

/** Least sideways travel, in CSS px, that counts as a swipe. */
export const SWIPE_MIN_DX = 60;
/** The move must be clearly sideways: at least this many times wider than tall. */
export const SWIPE_AXIS_RATIO = 1.8;
/** A slow drag reads as reading or selecting, not as a swipe. */
export const SWIPE_MAX_MS = 700;
/** Touches that start this close to a screen edge belong to the system's own gestures. */
export const SWIPE_EDGE_PX = 24;

/**
 * The section a finished swipe moves to, or null when the move was not a swipe or there is no
 * section on that side. A swipe to the left (dx < 0) shows the next section, as a page turns.
 */
export function swipeTarget<T>(
  order: readonly T[],
  current: T,
  dx: number,
  dy: number,
  ms: number,
): T | null {
  if (ms > SWIPE_MAX_MS) return null;
  if (Math.abs(dx) < SWIPE_MIN_DX) return null;
  if (Math.abs(dx) < Math.abs(dy) * SWIPE_AXIS_RATIO) return null;
  const index = order.indexOf(current);
  if (index < 0) return null;
  const next = index + (dx < 0 ? 1 : -1);
  if (next < 0 || next >= order.length) return null;
  return order[next];
}

/** True when the touch began somewhere that scrolls or edits sideways on its own. */
export function startsInSidewaysControl(target: EventTarget | null, boundary: Element): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== boundary) {
    if (el.matches('input, textarea, select, [contenteditable="true"], [role="tablist"], [role="slider"], [data-swipe-ignore]')) {
      return true;
    }
    const overflowX = getComputedStyle(el).overflowX;
    if ((overflowX === 'auto' || overflowX === 'scroll') && el.scrollWidth > el.clientWidth) return true;
    el = el.parentElement;
  }
  return false;
}
