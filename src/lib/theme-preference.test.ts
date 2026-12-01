import { describe, expect, it } from 'vitest'
import { themeToApply } from './theme-preference'

// The theme saved in the profile wins over this browser's on load (like the language and the
// main currency): a new device shows the person's theme without touching anything.

describe('themeToApply', () => {
  it("the profile's theme when this browser shows another", () => {
    expect(themeToApply('dark', 'light')).toBe('dark')
    expect(themeToApply('light', 'dark')).toBe('light')
  })
  it('"auto" (the screen\'s name) and "system" both follow the device', () => {
    expect(themeToApply('system', 'light')).toBe('system')
    expect(themeToApply('auto', 'dark')).toBe('system')
  })
  it('nothing to do when it already matches', () => {
    expect(themeToApply('dark', 'dark')).toBeNull()
    expect(themeToApply('auto', 'system')).toBeNull()
  })
  it('no theme saved, or a value the app does not know: leave this browser as it is', () => {
    expect(themeToApply(null, 'light')).toBeNull()
    expect(themeToApply('sepia', 'light')).toBeNull()
  })
  it('before next-themes knows the current theme, wait', () => {
    expect(themeToApply('dark', undefined)).toBeNull()
  })
})
