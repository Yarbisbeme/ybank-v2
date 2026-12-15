import { describe, expect, it } from 'vitest';
import { SWIPE_MAX_MS, SWIPE_MIN_DX, swipeTarget } from './swipe-tabs';

const order = ['currency', 'appearance', 'profile', 'ideas'] as const;

describe('swipeTarget', () => {
  it('a swipe to the left shows the next section', () => {
    expect(swipeTarget(order, 'currency', -120, 10, 200)).toBe('appearance');
  });

  it('a swipe to the right shows the previous section', () => {
    expect(swipeTarget(order, 'profile', 120, 10, 200)).toBe('appearance');
  });

  it('stops at both ends', () => {
    expect(swipeTarget(order, 'currency', 120, 0, 200)).toBeNull();
    expect(swipeTarget(order, 'ideas', -120, 0, 200)).toBeNull();
  });

  it('ignores short, slanted or slow moves', () => {
    expect(swipeTarget(order, 'currency', -(SWIPE_MIN_DX - 1), 0, 200)).toBeNull();
    expect(swipeTarget(order, 'currency', -120, 90, 200)).toBeNull();
    expect(swipeTarget(order, 'currency', -120, 0, SWIPE_MAX_MS + 1)).toBeNull();
  });

  it('ignores a section that is not in the list', () => {
    expect(swipeTarget(order, 'taller' as never, -120, 0, 200)).toBeNull();
  });
});
