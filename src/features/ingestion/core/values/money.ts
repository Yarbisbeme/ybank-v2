/**
 * Parses an amount as Dominican banks write it in their emails.
 *
 *   "RD$1,234.56"  "RD$ 1.234,56"  "DOP 1,234.56"  "US$12.50"  "USD 12,50"  "$ 1,234"  "1234"
 *
 * The amount is returned as an exact decimal STRING with two decimals ("1234.56"): money never
 * goes through floating point (AGENTS.md §5); Postgres stores it as numeric.
 *
 * Separators: when both "." and "," appear, the last one is the decimal separator. When only one
 * appears, it is decimal if exactly 1-2 digits follow it at the end ("12,50", "3.5"), and a
 * thousands separator if every group after the first has 3 digits ("1,234", "1.234.567").
 * Anything else is ambiguous and rejected rather than guessed.
 */

export type CurrencyCode = 'DOP' | 'USD'

export interface Money {
  /** Exact decimal, two places, no sign: "1234.56". */
  amount: string
  currency: CurrencyCode
}

const CURRENCY_MARKERS: ReadonlyArray<[RegExp, CurrencyCode]> = [
  [/\b(US\$|USD|U\$S|DÓLARES|DOLARES)/i, 'USD'],
  [/(RD\$|\bDOP\b|\bRD\b|PESOS)/i, 'DOP'],
]

export function detectCurrency(text: string): CurrencyCode | null {
  for (const [re, code] of CURRENCY_MARKERS) if (re.test(text)) return code
  return null
}

/** Normalises the digits of an amount to "1234.56"; null when it is not a clear amount. */
export function normalizeAmount(raw: string): string | null {
  const digits = raw.replace(/[^\d.,]/g, '')
  if (!/\d/.test(digits)) return null
  if (/^[.,]|[.,]{2,}|[.,]$/.test(digits)) return null

  const lastDot = digits.lastIndexOf('.')
  const lastComma = digits.lastIndexOf(',')
  let intPart: string
  let decPart = ''

  if (lastDot >= 0 && lastComma >= 0) {
    const decSep = lastDot > lastComma ? '.' : ','
    const thouSep = decSep === '.' ? ',' : '.'
    const [int, dec, ...rest] = digits.split(decSep)
    if (rest.length > 0 || dec.length < 1 || dec.length > 2 || dec.includes(thouSep)) return null
    if (!validThousands(int, thouSep)) return null
    intPart = int.split(thouSep).join('')
    decPart = dec
  } else {
    const sep = lastDot >= 0 ? '.' : lastComma >= 0 ? ',' : null
    if (!sep) {
      intPart = digits
    } else {
      const groups = digits.split(sep)
      const last = groups[groups.length - 1]
      if (groups.length === 2 && last.length >= 1 && last.length <= 2) {
        intPart = groups[0]
        decPart = last
      } else if (validThousands(digits, sep)) {
        intPart = groups.join('')
      } else {
        return null
      }
    }
  }

  if (!/^\d+$/.test(intPart) || (decPart && !/^\d+$/.test(decPart))) return null
  const int = intPart.replace(/^0+(?=\d)/, '')
  return `${int}.${decPart.padEnd(2, '0')}`
}

function validThousands(int: string, sep: string): boolean {
  const groups = int.split(sep)
  if (groups.length === 1) return /^\d+$/.test(int)
  return /^\d{1,3}$/.test(groups[0]) && groups.slice(1).every((g) => /^\d{3}$/.test(g))
}

/**
 * Amount + currency. `defaultCurrency` is the template's when the text has no marker
 * (e.g. "$ 1,234" in a peso account). Returns null when the amount is not clear.
 */
export function parseMoney(text: string, defaultCurrency?: CurrencyCode): Money | null {
  const currency = detectCurrency(text) ?? defaultCurrency
  if (!currency) return null
  // Keep a leading separator in the match so ",50" is rejected instead of read as 50.
  const match = text.match(/[.,]?\d[\d.,]*/)
  if (!match) return null
  const amount = normalizeAmount(match[0])
  if (!amount) return null
  return { amount, currency }
}
