import { describe, expect, it } from 'vitest';
import {
  formatLocalDate,
  getCalendarPresets,
  moveCalendarDate,
  parseLocalDate,
  resolvePopoverAlign,
} from './date-picker';

describe('parseLocalDate and formatLocalDate', () => {
  it('roundtrips valid YYYY-MM-DD dates without timezone drift', () => {
    const parsed = parseLocalDate('2026-11-25');
    expect(parsed).not.toBeNull();
    expect(parsed!.getFullYear()).toBe(2026);
    expect(parsed!.getMonth()).toBe(10);
    expect(parsed!.getDate()).toBe(25);
    expect(formatLocalDate(parsed!)).toBe('2026-11-25');
  });

  it('rejects malformed or impossible calendar dates', () => {
    expect(parseLocalDate('2026-02-30')).toBeNull();
    expect(parseLocalDate('2026-13-01')).toBeNull();
    expect(parseLocalDate('25-11-2026')).toBeNull();
    expect(parseLocalDate('')).toBeNull();
  });
});

describe('getCalendarPresets', () => {
  it('computes today, yesterday, this month, and last month presets', () => {
    const presets = getCalendarPresets(new Date(2026, 2, 1)); // 2026-03-01
    expect(presets).toEqual({
      today: '2026-03-01',
      yesterday: '2026-02-28',
      thisMonthStart: '2026-03-01',
      thisMonthEnd: '2026-03-31',
      lastMonthStart: '2026-02-01',
      lastMonthEnd: '2026-02-28',
    });
  });
});

describe('moveCalendarDate', () => {
  it('navigates days, weeks, week bounds, and months cleanly', () => {
    const base = new Date(2026, 11, 3); // Thu 2026-12-03
    expect(formatLocalDate(moveCalendarDate(base, 'ArrowLeft')!)).toBe('2026-12-02');
    expect(formatLocalDate(moveCalendarDate(base, 'ArrowRight')!)).toBe('2026-12-04');
    expect(formatLocalDate(moveCalendarDate(base, 'ArrowUp')!)).toBe('2026-11-26');
    expect(formatLocalDate(moveCalendarDate(base, 'ArrowDown')!)).toBe('2026-12-10');
    expect(formatLocalDate(moveCalendarDate(base, 'Home')!)).toBe('2026-11-30');
    expect(formatLocalDate(moveCalendarDate(base, 'End')!)).toBe('2026-12-06');
    expect(formatLocalDate(moveCalendarDate(base, 'PageUp')!)).toBe('2026-11-03');
    expect(formatLocalDate(moveCalendarDate(base, 'PageDown')!)).toBe('2027-01-03');
    expect(moveCalendarDate(base, 'Tab')).toBeNull();
  });
});

describe('resolvePopoverAlign', () => {
  it('flips to right alignment when left alignment would overflow a 390px viewport', () => {
    expect(
      resolvePopoverAlign({
        triggerLeft: 16,
        triggerRight: 180,
        viewportWidth: 390,
        popoverWidth: 288,
      }),
    ).toBe('left');

    expect(
      resolvePopoverAlign({
        triggerLeft: 205,
        triggerRight: 374,
        viewportWidth: 390,
        popoverWidth: 288,
      }),
    ).toBe('right');
  });
});
