'use client';

import { useEffect, useRef } from 'react';
import { useTheme } from '@teispace/next-themes';
import { themeToApply } from '@/lib/theme-preference';

/**
 * The profile's theme wins over this browser's, like the language (LocaleSync): a new device
 * shows the person's theme without touching anything.
 *
 * Once per page load: the layout read the profile when the page loaded, so applying it again after
 * the person changes the theme in Ajustes would put the old one back.
 */
export default function ThemeSync({ profileTheme }: { profileTheme: string | null }) {
  const { theme, setTheme } = useTheme();
  const done = useRef(false);

  useEffect(() => {
    if (done.current || theme === undefined) return;
    done.current = true;
    const next = themeToApply(profileTheme, theme);
    if (next) setTheme(next);
  }, [profileTheme, theme, setTheme]);

  return null;
}
