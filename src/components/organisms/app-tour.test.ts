import { describe, expect, it } from 'vitest';
import {
  APP_TOUR_STEPS,
  FOCUS_STEPS,
  computeTourCardPlacement,
  padTourTargetRect,
  routePath,
} from './app-tour';
import { CATALOGS } from '@/shared/i18n/catalogs';
import { LOCALES } from '@/shared/i18n/locales';

describe('APP_TOUR_STEPS', () => {
  // Owner approved 2026-12-08: three stops, all on Inicio, ending at the "Primeros pasos" list.
  it('is three stops on Inicio: your total, your cards, your first steps', () => {
    expect(APP_TOUR_STEPS.map((step) => step.id)).toEqual(['home-balance', 'home-cards', 'getting-started']);
    expect(APP_TOUR_STEPS.every((step) => step.route === '/dashboard')).toBe(true);
  });

  it('has no text of its own: each step is worded by the catalog in every language', () => {
    for (const step of [...APP_TOUR_STEPS, ...Object.values(FOCUS_STEPS)]) {
      expect(step).not.toHaveProperty('title');
      for (const locale of LOCALES) {
        const words = (CATALOGS[locale].tour.steps as Record<string, { title: string; description: string }>)[step.id];
        expect(words?.title, `${locale} ${step.id}`).toBeTruthy();
        expect(words?.description, `${locale} ${step.id}`).toBeTruthy();
      }
    }
  });
});

describe('FOCUS_STEPS ("Muéstrame")', () => {
  it('takes each first step to the exact control', () => {
    expect(FOCUS_STEPS.accounts).toMatchObject({ route: '/accounts', target: '[data-testid="accounts-new"]' });
    expect(FOCUS_STEPS.emails).toMatchObject({ route: '/settings?tab=emails', target: '[data-tour="bank-email-address"]' });
    expect(FOCUS_STEPS.statement).toMatchObject({ route: '/accounts', target: '[data-testid="accounts-import-statement"]' });
    expect(FOCUS_STEPS.move).toMatchObject({ route: null, target: '[data-tour="new-transaction"]' });
    expect(FOCUS_STEPS.style).toMatchObject({ route: '/accounts', target: '[data-tour="accounts-stage"]' });
  });

  it('adding accounts offers the Excel import as the secondary way', () => {
    expect(FOCUS_STEPS.accounts.secondary).toBe('import-accounts');
    expect(FOCUS_STEPS['import-accounts']).toMatchObject({
      route: '/settings?tab=import',
      target: '[data-tour="import-accounts-template"]',
    });
  });
});

describe('routePath', () => {
  it('drops the query, so the tour compares it with the pathname', () => {
    expect(routePath('/settings?tab=emails')).toBe('/settings');
    expect(routePath('/accounts')).toBe('/accounts');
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

describe('padTourTargetRect', () => {
  it('applies uniform padding on all four sides for compact controls near the bottom edge', () => {
    const padded = padTourTargetRect(
      { left: 169, top: 784, right: 221, bottom: 836, width: 52, height: 52 },
      { width: 390, height: 844 },
    );
    expect(padded).toEqual({
      left: 164,
      top: 779,
      width: 62,
      height: 62,
    });
  });

  it('uses full padding when ample space exists around a section', () => {
    const padded = padTourTargetRect(
      { left: 280, top: 100, right: 900, bottom: 280, width: 620, height: 180 },
      { width: 1280, height: 800 },
    );
    expect(padded).toEqual({
      left: 270,
      top: 90,
      width: 640,
      height: 200,
    });
  });

  it('clamps full-bleed horizontal sections cleanly within the viewport', () => {
    const padded = padTourTargetRect(
      { left: 0, top: 64, right: 390, bottom: 384, width: 390, height: 320 },
      { width: 390, height: 844 },
    );
    expect(padded).toEqual({
      left: 3,
      top: 54,
      width: 384,
      height: 340,
    });
  });
});
