/**
 * How a sheet comes and goes, kept apart from the component so it can be tested without a browser.
 * The sheet rises when the person opens it, sinks when they close it, and on phones follows their
 * finger down from its handle or title.
 */

/** Rise and sink (--duration-base). */
export const SHEET_MOTION_MS = 250;

/** Finger travel, in CSS px, before a touch on the handle or title counts as a drag and not a tap. */
export const SHEET_DRAG_SLOP_PX = 6;

/** Released past this share of its height, the sheet closes. */
export const SHEET_CLOSE_SHARE = 0.25;

/** A flick down at least this fast (px per ms) closes it from a short distance too. */
export const SHEET_FLICK_SPEED = 0.5;

/** A flick still has to travel this far, so a shaky tap never closes the sheet. */
export const SHEET_FLICK_MIN_PX = 24;

/** Dragged up, the sheet gives a little and no more. */
const SHEET_UP_GIVE_PX = 16;

/**
 * Where the sheet sits for a finger that has moved dy px from where it pressed (down is positive).
 * Down it follows the finger one to one; up it resists and stops after a few px.
 */
export function sheetDragOffset(dy: number): number {
  if (dy >= 0) return dy;
  return -SHEET_UP_GIVE_PX * (1 - Math.exp(dy / (SHEET_UP_GIVE_PX * 3)));
}

/** True when a drag released dy px down, at `speed` px/ms (down positive), closes a sheet `height` px tall. */
export function sheetDragCloses(dy: number, speed: number, height: number): boolean {
  if (dy <= 0 || height <= 0) return false;
  if (dy >= height * SHEET_CLOSE_SHARE) return true;
  return speed >= SHEET_FLICK_SPEED && dy >= SHEET_FLICK_MIN_PX;
}

/** How dark the backdrop stays (0 to 1) while the sheet is dragged dy px down. */
export function sheetBackdropShare(dy: number, height: number): number {
  if (height <= 0 || dy <= 0) return 1;
  return Math.max(0, 1 - dy / height);
}
