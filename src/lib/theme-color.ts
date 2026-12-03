export const THEME_COLOR_LIGHT = '#f4f3ef';
export const THEME_COLOR_DARK = '#0e0e10';

/** Resolves the system status/navigation bar color matching YBank's active canvas material. */
export function resolveThemeColor(resolvedTheme?: string | null): string {
  return resolvedTheme === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
}
