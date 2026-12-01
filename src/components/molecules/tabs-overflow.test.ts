import { describe, expect, it } from 'vitest';
import { hasHorizontalOverflow } from './tabs-overflow';

describe('hasHorizontalOverflow', () => {
  it('returns false when content fits within the viewport', () => {
    expect(hasHorizontalOverflow(0, 350, 350)).toBe(false);
    expect(hasHorizontalOverflow(0, 400, 350)).toBe(false);
  });

  it('returns false when layout has zero width', () => {
    expect(hasHorizontalOverflow(0, 0, 500)).toBe(false);
  });

  it('returns true when content overflows to the right', () => {
    expect(hasHorizontalOverflow(0, 350, 500)).toBe(true);
    expect(hasHorizontalOverflow(120, 350, 500)).toBe(true);
  });

  it('returns false once scrolled to the right end within sub-pixel tolerance', () => {
    expect(hasHorizontalOverflow(150, 350, 500)).toBe(false);
    expect(hasHorizontalOverflow(148.5, 350, 500)).toBe(false);
  });
});
