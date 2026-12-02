/**
 * Parses dates as bank emails write them. Each template DECLARES its format: "02/03/2026" is
 * 2 March in DD/MM and 3 February in MM/DD, so guessing would silently swap day and month.
 *
 * Returns "YYYY-MM-DD" (the movement's local date in the Dominican Republic, AGENTS.md §9) or
 * null when the text does not match the format or the date does not exist (31/02).
 */

export type DateFormat = 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'D MMM YYYY'

const MONTHS: Record<string, number> = {
  ene: 1, enero: 1, feb: 2, febrero: 2, mar: 3, marzo: 3, abr: 4, abril: 4, may: 5, mayo: 5,
  jun: 6, junio: 6, jul: 7, julio: 7, ago: 8, agosto: 8, sep: 9, sept: 9, set: 9, septiembre: 9,
  setiembre: 9, oct: 10, octubre: 10, nov: 11, noviembre: 11, dic: 12, diciembre: 12,
}

const pad = (n: number) => String(n).padStart(2, '0')

export function isValidDate(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1) return false
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return d <= daysInMonth
}

function build(y: number, m: number, d: number): string | null {
  return isValidDate(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null
}

/** Two-digit years are 20xx (bank emails are recent). */
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))

export function parseDate(text: string, format: DateFormat): string | null {
  const t = text.normalize('NFKC').trim().toLowerCase()
  switch (format) {
    // Digit look-arounds instead of \b: "2026-11-25T10:00" has no word boundary after the day.
    case 'DD/MM/YYYY': {
      const m = t.match(/(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/)
      return m ? build(fullYear(m[3]), Number(m[2]), Number(m[1])) : null
    }
    case 'MM/DD/YYYY': {
      const m = t.match(/(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/)
      return m ? build(fullYear(m[3]), Number(m[1]), Number(m[2])) : null
    }
    case 'YYYY-MM-DD': {
      const m = t.match(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/)
      return m ? build(Number(m[1]), Number(m[2]), Number(m[3])) : null
    }
    case 'D MMM YYYY': {
      // "25 nov. 2026", "25 de noviembre de 2026", "25-nov-2026"
      const m = t.match(/(?<!\d)(\d{1,2})(?:\s+de)?[\s-]+([a-záéíóú]+)\.?(?:\s+de)?[\s-]+(\d{4})(?!\d)/)
      if (!m) return null
      const month = MONTHS[m[2].normalize('NFD').replace(/[̀-ͯ]/g, '')]
      return month ? build(Number(m[3]), month, Number(m[1])) : null
    }
  }
}

/** "14:05", "2:05 PM", "02:05:33 p.m." -> "HH:mm" (24 h); null when there is no valid time. */
export function parseTime(text: string): string | null {
  const t = text.normalize('NFKC').toLowerCase().replace(/\./g, '')
  const m = t.match(/(?<!\d)(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?(?![a-z\d])/)
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2])
  // Banreservas writes a 24 h time with a redundant suffix ("18:04 PM"): that hour is unambiguous.
  if (m[3] === 'pm' && h > 12 && h <= 23) return `${pad(h)}:${pad(min)}`
  if (m[3]) {
    if (h < 1 || h > 12) return null
    if (m[3] === 'pm' && h !== 12) h += 12
    if (m[3] === 'am' && h === 12) h = 0
  }
  if (h > 23 || min > 59) return null
  return `${pad(h)}:${pad(min)}`
}
