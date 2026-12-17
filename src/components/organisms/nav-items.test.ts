import { describe, expect, it } from 'vitest';
import { MOBILE_NAV_ITEMS, mobileNavIndex, navDirection, reviewBadges } from './nav-items';

describe('MOBILE_NAV_ITEMS', () => {
  it('has Inicio, Movimientos and Ajustes, without Cuentas', () => {
    expect(MOBILE_NAV_ITEMS.map((item) => item.href)).toEqual(['/dashboard', '/transactions', '/settings']);
  });
});

describe('mobileNavIndex', () => {
  it('marks the tab of each main route', () => {
    expect(mobileNavIndex('/dashboard')).toBe(0);
    expect(mobileNavIndex('/transactions')).toBe(1);
    expect(mobileNavIndex('/settings')).toBe(2);
  });

  it('keeps Inicio marked while Cuentas is open', () => {
    expect(mobileNavIndex('/accounts')).toBe(0);
    expect(mobileNavIndex('/accounts/import-accounts')).toBe(0);
  });

  it('marks no tab on other routes', () => {
    expect(mobileNavIndex('/onboarding')).toBe(-1);
  });
});

describe('navDirection', () => {
  it('moves forward to a route further right', () => {
    expect(navDirection('/dashboard', '/transactions')).toBe('forward');
    expect(navDirection('/dashboard', '/accounts')).toBe('forward');
    expect(navDirection('/accounts', '/settings')).toBe('forward');
  });

  it('moves back to a route further left', () => {
    expect(navDirection('/settings', '/dashboard')).toBe('back');
    expect(navDirection('/accounts', '/dashboard')).toBe('back');
  });

  it('has no direction within a route or outside the main ones', () => {
    expect(navDirection('/settings', '/settings')).toBeNull();
    expect(navDirection('/accounts', '/accounts/import-accounts')).toBeNull();
    expect(navDirection('/onboarding', '/dashboard')).toBeNull();
  });
});

describe('reviewBadges', () => {
  it('puts the review count on Inicio, where the Buzón opens, and not on Movimientos (audit A2)', () => {
    expect(reviewBadges(3)).toEqual({ '/dashboard': 3 });
  });

  it('counts nothing when nothing waits', () => {
    expect(reviewBadges(0)).toEqual({ '/dashboard': 0 });
  });
});
