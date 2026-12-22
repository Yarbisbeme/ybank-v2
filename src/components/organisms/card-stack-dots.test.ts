import { describe, expect, it } from 'vitest';
import { STACK_DOT_WINDOW, stackDotScale, stackDotWindow } from './card-stack';

describe('stackDotWindow', () => {
  it('shows every dot when there are seven accounts or fewer', () => {
    expect(stackDotWindow(1, 0)).toEqual({ start: 0, end: 0 });
    expect(stackDotWindow(5, 4)).toEqual({ start: 0, end: 4 });
    expect(stackDotWindow(7, 6)).toEqual({ start: 0, end: 6 });
  });

  it('never shows more than seven dots, and always the front one', () => {
    for (let active = 0; active < 52; active += 1) {
      const window = stackDotWindow(52, active);
      expect(window.end - window.start + 1).toBe(STACK_DOT_WINDOW);
      expect(active).toBeGreaterThanOrEqual(window.start);
      expect(active).toBeLessThanOrEqual(window.end);
      expect(window.start).toBeGreaterThanOrEqual(0);
      expect(window.end).toBeLessThanOrEqual(51);
    }
  });

  it('centres the front dot in the middle and holds the window at the ends', () => {
    expect(stackDotWindow(52, 0)).toEqual({ start: 0, end: 6 });
    expect(stackDotWindow(52, 2)).toEqual({ start: 0, end: 6 });
    expect(stackDotWindow(52, 20)).toEqual({ start: 17, end: 23 });
    expect(stackDotWindow(52, 51)).toEqual({ start: 45, end: 51 });
  });
});

describe('stackDotScale', () => {
  it('draws every dot full size when nothing is hidden', () => {
    const window = stackDotWindow(5, 2);
    for (let i = 0; i < 5; i += 1) expect(stackDotScale(i, window, 5)).toBe(1);
  });

  it('shrinks only the edge that has more accounts past it', () => {
    const atStart = stackDotWindow(52, 0);
    expect(stackDotScale(0, atStart, 52)).toBe(1);
    expect(stackDotScale(5, atStart, 52)).toBe(0.75);
    expect(stackDotScale(6, atStart, 52)).toBe(0.5);

    const middle = stackDotWindow(52, 20);
    expect(stackDotScale(17, middle, 52)).toBe(0.5);
    expect(stackDotScale(18, middle, 52)).toBe(0.75);
    expect(stackDotScale(20, middle, 52)).toBe(1);
    expect(stackDotScale(23, middle, 52)).toBe(0.5);

    const atEnd = stackDotWindow(52, 51);
    expect(stackDotScale(45, atEnd, 52)).toBe(0.5);
    expect(stackDotScale(51, atEnd, 52)).toBe(1);
  });

  it('never shrinks the front dot', () => {
    for (let active = 0; active < 52; active += 1) {
      expect(stackDotScale(active, stackDotWindow(52, active), 52)).toBe(1);
    }
  });

  it('gives dots outside the window no size', () => {
    expect(stackDotScale(30, stackDotWindow(52, 0), 52)).toBe(0);
  });
});
