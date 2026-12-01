import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { LOCALE_COOKIE, resolveLocale } from '@/shared/i18n/locales';
import { CATALOGS } from '@/shared/i18n/catalogs';

/**
 * Web adapter of the shared i18n design: next-intl reads the same ICU catalogs a mobile client
 * would. The language is not in the URL (the app is private and the language is a preference):
 * the person's choice (cookie, kept in sync with the profile), else the browser, else Spanish.
 */
export default getRequestConfig(async () => {
  const locale = resolveLocale({
    saved: (await cookies()).get(LOCALE_COOKIE)?.value,
    acceptLanguage: (await headers()).get('accept-language'),
  });
  return {
    locale,
    messages: CATALOGS[locale],
    // Dates are local dates of the Dominican Republic (AGENTS.md §9).
    timeZone: 'America/Santo_Domingo',
  };
});
