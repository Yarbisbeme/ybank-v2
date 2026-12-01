'use client';

import { useEffect } from 'react';
import { useLocale } from 'next-intl';
import { writeLocaleCookie } from '@/i18n/locale-cookie';
import { isLocale } from '@/shared/i18n/locales';

/**
 * The profile's language wins over this browser's: on a new device (no cookie yet, or one set
 * before the person changed it elsewhere) the app switches to the language saved in the profile.
 *
 * A full reload, not router.refresh(): a refresh started during the first load (or cut short by a
 * navigation) could leave the page in the old language. It happens once per device: after it the
 * cookie matches the profile, so there is no loop.
 */
export default function LocaleSync({ profileLanguage }: { profileLanguage: string | null }) {
  const locale = useLocale();

  useEffect(() => {
    if (isLocale(profileLanguage) && profileLanguage !== locale) {
      writeLocaleCookie(profileLanguage);
      window.location.reload();
    }
  }, [profileLanguage, locale]);

  return null;
}
