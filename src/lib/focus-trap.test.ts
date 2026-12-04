import { describe, expect, it } from 'vitest';
import { getNextTrappedFocusIndex } from './focus-trap';

describe('getNextTrappedFocusIndex', () => {
  it('returns -1 when there are no focusable elements', () => {
    expect(getNextTrappedFocusIndex(0, -1, false)).toBe(-1);
    expect(getNextTrappedFocusIndex(0, 0, true)).toBe(-1);
  });

  it('wraps Tab forward from last item or outside focus back to index 0', () => {
    expect(getNextTrappedFocusIndex(4, 3, false)).toBe(0);
    expect(getNextTrappedFocusIndex(4, -1, false)).toBe(0);
    expect(getNextTrappedFocusIndex(4, 1, false)).toBe(-1);
  });

  it('wraps Shift+Tab backward from first item or outside focus to last index', () => {
    expect(getNextTrappedFocusIndex(4, 0, true)).toBe(3);
    expect(getNextTrappedFocusIndex(4, -1, true)).toBe(3);
    expect(getNextTrappedFocusIndex(4, 2, true)).toBe(-1);
  });
});
