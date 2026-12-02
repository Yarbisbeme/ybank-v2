/** The themes next-themes applies; "auto" on screen is "system". */
export type AppliedTheme = 'light' | 'dark' | 'system'

const fromProfile = (pref: string | null | undefined): AppliedTheme | null =>
  pref === 'light' || pref === 'dark' || pref === 'system' ? pref : pref === 'auto' ? 'system' : null

/**
 * Which theme to switch to so this browser shows the profile's, or null when nothing changes
 * (no theme saved, an unknown value, already the same, or the current theme not known yet).
 */
export function themeToApply(
  profileTheme: string | null | undefined,
  currentTheme: string | undefined,
): AppliedTheme | null {
  const wanted = fromProfile(profileTheme)
  if (!wanted || currentTheme === undefined) return null
  return wanted === currentTheme ? null : wanted
}
