const OVERFLOW_TOLERANCE_PX = 2;

/** Returns true when horizontal scroll content extends past the right edge. */
export function hasHorizontalOverflow(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): boolean {
  if (clientWidth <= 0 || scrollWidth <= clientWidth) {
    return false;
  }
  return scrollLeft + clientWidth < scrollWidth - OVERFLOW_TOLERANCE_PX;
}
