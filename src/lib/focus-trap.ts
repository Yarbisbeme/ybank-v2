export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Returns focusable descendants inside a dialog container in DOM order. */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * Resolves whether a Tab / Shift+Tab key press inside a modal trap must wrap manually.
 * Returns -1 when there are no focusables or native browser Tab order should proceed.
 */
export function getNextTrappedFocusIndex(
  length: number,
  currentIndex: number,
  shiftKey: boolean,
): number {
  if (length <= 0) {
    return -1;
  }

  if (shiftKey) {
    if (currentIndex <= 0) {
      return length - 1;
    }
    return -1;
  }

  if (currentIndex === -1 || currentIndex >= length - 1) {
    return 0;
  }

  return -1;
}
