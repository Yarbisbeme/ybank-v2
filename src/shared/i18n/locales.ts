/**
 * Languages of YBank and how one is chosen. Pure (no Next, React or Supabase): the web app and
 * the future mobile apps share it, together with the ICU catalogs in ./messages (owner's
 * decision, 2026-11-30: one clean, portable i18n design).
 */

/** Spanish (Dominican Republic) is the source language; English the first translation. */
export const LOCALES = ['es', 'en'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'es'

/** Cookie holding the person's choice on this browser (the profile keeps it across devices). */
export const LOCALE_COOKIE = 'YBANK_LOCALE'

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/**
 * The first supported language in an Accept-Language header, by preference (q), ignoring the
 * region ("es-DO" → "es"). Null when none is supported.
 */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';')
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='))
      return { lang: tag.trim().toLowerCase().split('-')[0], q: q ? Number(q.slice(2)) || 0 : 1, index }
    })
    .filter((entry) => entry.lang && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
  return ranked.map((entry) => entry.lang).find(isLocale) ?? null
}

/** The person's saved choice, else the browser's language, else Spanish. */
export function resolveLocale(input: { saved?: string | null; acceptLanguage?: string | null }): Locale {
  if (isLocale(input.saved)) return input.saved
  return localeFromAcceptLanguage(input.acceptLanguage) ?? DEFAULT_LOCALE
}
