import { describe, expect, it } from 'vitest';
import { SWIPE_EDGE_GIVE_PX, SWIPE_MAX_MS, SWIPE_MIN_DX, swipeFollow, swipeTarget } from './swipe-tabs';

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

describe('swipeFollow', () => {
  it('follows the finger when there is a section on that side', () => {
    expect(swipeFollow(-120, true)).toBe(-120);
    expect(swipeFollow(90, true)).toBe(90);
  });

  it('only gives a little when there is nothing on that side', () => {
    expect(swipeFollow(80, false)).toBe(20);
    expect(swipeFollow(-80, false)).toBe(-20);
  });

  it('never gives more than the edge allows', () => {
    expect(swipeFollow(1000, false)).toBe(SWIPE_EDGE_GIVE_PX);
    expect(swipeFollow(-1000, false)).toBe(-SWIPE_EDGE_GIVE_PX);
  });
});
