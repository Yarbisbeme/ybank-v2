import { describe, expect, it } from 'vitest';
import { APP_TOUR_STEPS, computeTourCardPlacement } from './app-tour';

describe('APP_TOUR_STEPS', () => {
  it('covers all four main screens across 5 steps ending at /settings', () => {
    expect(APP_TOUR_STEPS).toHaveLength(5);
    expect(APP_TOUR_STEPS.map((step) => step.route)).toEqual([
      '/dashboard',
      '/dashboard',
      '/accounts',
      '/transactions',
      '/settings',
    ]);
  });
});

describe('computeTourCardPlacement', () => {
  it('centers the card when no target rect is found', () => {
    const placement = computeTourCardPlacement(
      null,
      { width: 390, height: 844 },
      200,
    );
    expect(placement.centered).toBe(true);
    expect(placement.width).toBe(358);
    expect(placement.top).toBe(322);
    expect(placement.left).toBe(16);
  });

  it('places card below top target on desktop', () => {
    const placement = computeTourCardPlacement(
      { left: 280, top: 100, width: 620, height: 180 },
      { width: 1280, height: 800 },
      200,
    );
    expect(placement.centered).toBe(false);
    expect(placement.top).toBe(294);
    expect(placement.width).toBe(360);
    expect(placement.left).toBe(410);
  });

  it('places card above bottom-nav + button on mobile', () => {
    const placement = computeTourCardPlacement(
      { left: 169, top: 775, width: 52, height: 52 },
      { width: 390, height: 844 },
      200,
    );
    expect(placement.centered).toBe(false);
    expect(placement.top).toBe(561);
    expect(placement.left).toBe(16);
  });

  it('centers safely when a target spans nearly the entire viewport height', () => {
    const placement = computeTourCardPlacement(
      { left: 20, top: 40, width: 350, height: 740 },
      { width: 390, height: 844 },
      200,
    );
    expect(placement.centered).toBe(true);
    expect(placement.top).toBe(322);
  });
});
