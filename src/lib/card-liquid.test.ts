import { describe, expect, it } from 'vitest';
import { LIQUID_MATERIALS, createLiquidRun, liquidClipPath, liquidSurface, pickLiquidMaterial, themeLiquidFrames } from './card-liquid';

const W = 310;
const H = 195;
/** How high the liquid stands at each point, as a share of the card (0 bottom, 1 top). */
const heights = (points: [number, number][]) => points.map(([, y]) => (H - y) / H);

describe.each(LIQUID_MATERIALS)('a card filling with %s', (material) => {
  const fill = createLiquidRun(material, 'full');
  const times = Array.from({ length: 91 }, (_, i) => (i / 90) * fill.duration);

  it('starts empty and ends with the whole card covered', () => {
    expect(Math.max(...heights(liquidSurface(fill, 0, W, H)))).toBeLessThanOrEqual(0);
    expect(Math.min(...heights(liquidSurface(fill, fill.duration, W, H)))).toBeGreaterThanOrEqual(1);
  });

  it('only ever rises: the colour never goes back by itself', () => {
    for (let i = 1; i < times.length; i++) expect(fill.levelAt(times[i])).toBeGreaterThanOrEqual(fill.levelAt(times[i - 1]));
  });

  it('is never square: no step, no fold, anywhere on the way up', () => {
    for (const t of times) {
      const points = liquidSurface(fill, t, W, H);
      for (let i = 1; i < points.length; i++) {
        const dx = points[i][0] - points[i - 1][0];
        expect(dx).toBeGreaterThan(0);
        expect(Math.abs(points[i][1] - points[i - 1][1]) / dx).toBeLessThan(2);
      }
    }
  });

  it('makes a wave one can see, and is calm at the end', () => {
    const swing = (t: number) => {
      const h = heights(liquidSurface(fill, t, W, H));
      return Math.max(...h) - Math.min(...h);
    };
    expect(Math.max(...times.map(swing))).toBeGreaterThan(0.2);
    expect(swing(fill.duration)).toBeLessThan(0.2);
  });

  it.each([0.4, 0.8, 1.2, 1.8])('undoing at %ss goes on from that very surface and empties the card', (at) => {
    const drain = createLiquidRun(material, 'empty', { run: fill, t: at });
    if (fill.levelAt(at) < 1) {
      const before = liquidSurface(fill, at, W, H);
      const after = liquidSurface(drain, 0, W, H);
      after.forEach(([, y], i) => expect(y).toBeCloseTo(before[i][1], 0));
    }
    for (let i = 1; i <= 60; i++) {
      expect(drain.levelAt((i / 60) * drain.duration)).toBeLessThanOrEqual(drain.levelAt(((i - 1) / 60) * drain.duration));
    }
    expect(Math.max(...heights(liquidSurface(drain, drain.duration, W, H)))).toBeLessThanOrEqual(0);
    expect(drain.duration).toBeLessThan(fill.duration);
  });

  it('leaves through the corner it came in by: the surface dips there first', () => {
    const drain = createLiquidRun(material, 'empty', { run: fill, t: fill.duration });
    const h = heights(liquidSurface(drain, drain.duration * 0.5, W, H));
    expect(h[3]).toBeLessThan(h[h.length - 4]);
  });

  it('fills again from where it was when the undo could not be saved', () => {
    const drain = createLiquidRun(material, 'empty', { run: fill, t: fill.duration });
    const refill = createLiquidRun(material, 'full', { run: drain, t: 0.5 });
    expect(refill.levelAt(0)).toBeCloseTo(drain.levelAt(0.5), 5);
    expect(refill.duration).toBeLessThan(fill.duration);
    expect(Math.min(...heights(liquidSurface(refill, refill.duration, W, H)))).toBeGreaterThanOrEqual(1);
  });
});

describe('liquidClipPath', () => {
  it('is a closed CSS path with no invalid numbers', () => {
    const clip = liquidClipPath(createLiquidRun('ink', 'full'), 0.7, W, H, 'front');
    expect(clip).toMatch(/^path\('M .* Z'\)$/);
    expect(clip).not.toMatch(/NaN|Infinity/);
  });
});

describe.each([[390, 844], [1440, 900]])('the theme rising as ink on a %s × %s screen', (width, height) => {
  const { frames, duration } = themeLiquidFrames(width, height);
  const ys = (clip: string) => [...clip.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[2]));

  it('starts below the screen and ends covering all of it', () => {
    expect(Math.min(...ys(frames[0]))).toBeGreaterThanOrEqual(height);
    expect(Math.max(...ys(frames[frames.length - 1]).filter((y) => y < height))).toBeLessThanOrEqual(0);
  });

  it('is the same liquid as the cards, at the same pace', () => {
    expect(duration).toBeCloseTo(createLiquidRun('ink', 'full').duration, 5);
    expect(frames.length).toBeGreaterThan(30);
    for (const clip of frames) expect(clip).not.toMatch(/NaN|Infinity/);
  });
});

describe('pickLiquidMaterial', () => {
  it('never repeats the last one, whatever chance says', () => {
    for (const last of LIQUID_MATERIALS) {
      for (const roll of [0, 0.3, 0.5, 0.99999]) expect(pickLiquidMaterial(last, () => roll)).not.toBe(last);
    }
  });

  it('can pick any of the three the first time', () => {
    expect(new Set([0, 0.4, 0.9].map((roll) => pickLiquidMaterial(null, () => roll)))).toEqual(new Set(LIQUID_MATERIALS));
  });
});
