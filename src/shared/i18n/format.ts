/**
 * Dates in the app's language, from Intl (no hard-coded month lists). Pure: web and mobile share
 * them. Money is not here on purpose: it keeps its own format in every language (DOP 48,250.00).
 */
import { INTL_LOCALE } from './catalogs'
import type { Locale } from './locales'

/** Name of a month (0-11), e.g. "noviembre" / "November". */
export function monthName(monthIndex: number, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { month: 'long' }).format(new Date(2000, monthIndex, 1))
}

/**
 * A local date (YYYY-MM-DD, AGENTS.md §9) as day and short month: "28 nov" / "Nov 28". Built from
 * its parts so no time zone can move it to another day.
 */
export function shortDate(isoDate: string, locale: Locale, options?: { withYear?: boolean }): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return isoDate
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    day: 'numeric',
    month: 'short',
    ...(options?.withYear ? { year: 'numeric' } : {}),
  })
    .format(new Date(y, m - 1, d))
    .replace('.', '')
}
