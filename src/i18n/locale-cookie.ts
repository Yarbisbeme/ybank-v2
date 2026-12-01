import { LOCALE_COOKIE, type Locale } from '@/shared/i18n/locales';

/** Remembers the language in this browser (read by src/i18n/request.ts on every request). */
export function writeLocaleCookie(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}
