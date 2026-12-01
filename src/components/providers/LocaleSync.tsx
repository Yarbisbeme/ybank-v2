'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from 'next-intl';
import { writeLocaleCookie } from '@/i18n/locale-cookie';
import { isLocale } from '@/shared/i18n/locales';

/**
 * The profile's language wins over this browser's: on a new device (no cookie yet, or one set
 * before the person changed it elsewhere) the app switches to the language saved in the profile.
 */
export default function LocaleSync({ profileLanguage }: { profileLanguage: string | null }) {
  const locale = useLocale();
  const router = useRouter();

  useEffect(() => {
    if (isLocale(profileLanguage) && profileLanguage !== locale) {
      writeLocaleCookie(profileLanguage);
      router.refresh();
    }
  }, [profileLanguage, locale, router]);

  return null;
}
