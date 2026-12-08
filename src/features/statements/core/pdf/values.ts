/**
 * Amounts and dates as banks print them in their statements. Amounts stay decimal strings: the
 * money arithmetic belongs to Postgres. The only sums done here are in integer cents, to check that
 * a reader did not miss a line (checkTotals).
 */

export interface ParsedAmount {
  /** Positive decimal string with two decimals, e.g. "1250.00". */
  amount: string
  negative: boolean
}

/** "RD$ 1,250.5", "- RD$ 7.25", "US$6.99", "3,000.00" → { amount: "1250.50", negative }. */
export function parseAmount(raw: string): ParsedAmount | null {
  let s = raw.replace(/\s+/g, '')
  let negative = false
  if (s.startsWith('-')) {
    negative = true
    s = s.slice(1)
  }
  s = s.replace(/^(RD|US|U)?\$/i, '')
  if (s.startsWith('-')) {
    negative = !negative
    s = s.slice(1)
  }
  if (!/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(s)) return null
  const [whole, decimals = ''] = s.replace(/,/g, '').split('.')
  return { amount: `${whole.replace(/^0+(?=\d)/, '')}.${decimals.padEnd(2, '0')}`, negative }
}

export function isAmount(raw: string): boolean {
  return parseAmount(raw) !== null
}

function iso(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** "7/12/26", "10/11/2026" (day first) → "2026-12-07". */
export function parseDayMonthYear(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/)
  if (!m) return null
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  return iso(year, Number(m[2]), Number(m[1]))
}

const SPANISH_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

function spanishMonth(raw: string): number | null {
  const i = SPANISH_MONTHS.indexOf(raw.trim().toLowerCase().slice(0, 3))
  return i < 0 ? null : i + 1
}

/** "15 nov 2026", "11 dic 2026" → "2026-11-15". */
export function parseSpanishDate(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\s+([a-záéíóú]+)\.?\s+(\d{4})$/i)
  if (!m) return null
  const month = spanishMonth(m[2])
  return month ? iso(Number(m[3]), month, Number(m[1])) : null
}

/** "16 oct - 15 nov 2026" (the start may omit its year) → both ends. */
export function parseSpanishPeriod(raw: string): { start: string; end: string } | null {
  const m = raw.trim().match(/^(\d{1,2})\s+([a-záéíóú]+)\.?(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([a-záéíóú]+)\.?\s+(\d{4})$/i)
  if (!m) return null
  const startMonth = spanishMonth(m[2])
  const endMonth = spanishMonth(m[5])
  if (!startMonth || !endMonth) return null
  const endYear = Number(m[6])
  const startYear = m[3] ? Number(m[3]) : startMonth > endMonth ? endYear - 1 : endYear
  const start = iso(startYear, startMonth, Number(m[1]))
  const end = iso(endYear, endMonth, Number(m[4]))
  return start && end ? { start, end } : null
}

/** The day after the same date one month earlier: the first day of a monthly cycle ending on `end`. */
export function cycleStart(end: string): string {
  const [y, m, d] = end.split('-').map(Number)
  const lastDayOfPrevMonth = new Date(Date.UTC(y, m - 1, 0)).getUTCDate()
  const prev = new Date(Date.UTC(y, m - 2, Math.min(d, lastDayOfPrevMonth)))
  prev.setUTCDate(prev.getUTCDate() + 1)
  return prev.toISOString().slice(0, 10)
}

function cents(amount: string): bigint {
  const negative = amount.startsWith('-')
  const [whole, decimals = '0'] = amount.replace(/^-/, '').split('.')
  const value = BigInt(whole) * BigInt(100) + BigInt(decimals.padEnd(2, '0').slice(0, 2))
  return negative ? -value : value
}

/** A balance as the statement prints it, signed: "- RD$ 50.00" (in the person's favour) → "-50.00". */
export function signedAmount(raw: string): string | null {
  const parsed = parseAmount(raw)
  if (!parsed) return null
  return parsed.negative && parsed.amount !== '0.00' ? `-${parsed.amount}` : parsed.amount
}

/**
 * Whether opening + charges - payments = closing, as the bank printed them. A reader that misses or
 * misreads a line fails this check, so the statement says so instead of being trusted.
 */
export function checkTotals(input: {
  opening: string
  closing: string
  lines: readonly { amount: string; direction: 'debit' | 'credit' }[]
}): boolean {
  let total = cents(input.opening)
  for (const line of input.lines) {
    total += line.direction === 'debit' ? cents(line.amount) : -cents(line.amount)
  }
  return total === cents(input.closing)
}
