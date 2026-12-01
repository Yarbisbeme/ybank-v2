'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useUpdateProfile } from '@/hooks/useCatalogs';
import { writeLocaleCookie } from '@/i18n/locale-cookie';
import type { Locale } from '@/shared/i18n/locales';

/**
 * The person's language: saved in the profile (every device) and in a cookie (this browser, so
 * the server renders it without a lookup). Changing it re-renders the app in place.
 */
export function useLocalePreference() {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('settings.language');
  const { mutate: updateProfile, isPending } = useUpdateProfile();

  const setLocale = (next: Locale) => {
    if (next === locale) return;
    writeLocaleCookie(next);
    router.refresh();
    updateProfile(
      { language: next },
      // The screen already speaks the new language; only the other devices would miss it.
      { onError: (error) => toast.error(t('error', { message: error.message })) },
    );
  };

  return { locale, setLocale, isSaving: isPending };
}
