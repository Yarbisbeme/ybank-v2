import { describe, expect, it } from 'vitest';
import {
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  resolveThemeColor,
} from './theme-color';

describe('resolveThemeColor', () => {
  it('returns dark ink canvas for dark theme', () => {
    expect(resolveThemeColor('dark')).toBe(THEME_COLOR_DARK);
    expect(resolveThemeColor('dark')).toBe('#0e0e10');
  });

  it('defaults to bone canvas for light or unknown values', () => {
    expect(resolveThemeColor('light')).toBe(THEME_COLOR_LIGHT);
    expect(resolveThemeColor('light')).toBe('#f4f3ef');
    expect(resolveThemeColor(undefined)).toBe(THEME_COLOR_LIGHT);
    expect(resolveThemeColor(null)).toBe(THEME_COLOR_LIGHT);
  });
});
