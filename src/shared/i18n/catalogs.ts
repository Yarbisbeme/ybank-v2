/**
 * ICU MessageFormat catalogs, one JSON per language, keyed by area (nav, settings…). Plain data:
 * the web adapter (next-intl) and a future mobile client (FormatJS / i18next-icu) read the same
 * files. Spanish is the source; catalog.test.ts fails if a language misses a key.
 */
import es from './messages/es.json'
import en from './messages/en.json'
import type { Locale } from './locales'

export type Messages = typeof es

export const CATALOGS: Record<Locale, Messages> = { es, en }

/** Region used for dates and numbers (money keeps its own format: currency code first). */
export const INTL_LOCALE: Record<Locale, string> = { es: 'es-DO', en: 'en-US' }
