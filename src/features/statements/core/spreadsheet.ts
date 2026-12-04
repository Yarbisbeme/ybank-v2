import type {
  NormalizedStatement,
  SpreadsheetColumnMap,
  StatementCurrency,
  StatementDirection,
  StatementLine,
  StatementSourceFormat,
} from './types.ts'

export type SkippedRowReason = 'invalid_date' | 'invalid_amount' | 'missing_description'

export interface SkippedSpreadsheetRow {
  rowNumber: number
  reason: SkippedRowReason
  rawDate: string
  rawDescription: string
}

export interface SpreadsheetBuildResult {
  statement: NormalizedStatement | null
  lines: StatementLine[]
  skippedRows: SkippedSpreadsheetRow[]
  validCount: number
  periodStart: string | null
  periodEnd: string | null
}

const DATE_HINTS = ['fecha posteo', 'fecha transaccion', 'fecha', 'date', 'dia', 'posted']
const DESC_HINTS = ['descripcion', 'concepto', 'detalle', 'comercio', 'description', 'memo', 'beneficiario']
const DEBIT_HINTS = ['debito', 'cargo', 'cargos', 'retiro', 'retiros', 'salida', 'salidas', 'debit', 'withdrawal']
const CREDIT_HINTS = ['credito', 'abono', 'abonos', 'deposito', 'depositos', 'entrada', 'entradas', 'credit', 'deposit']
const AMOUNT_HINTS = ['monto', 'valor', 'importe', 'amount', 'total']
const REF_HINTS = ['referencia', 'no referencia', 'comprobante', 'reference', 'ref', 'autorizacion']
const EXTRA_HEADER_HINTS = ['balance', 'saldo', 'moneda', 'currency', 'tipo']

export function normalizeHeaderText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function headerSignature(headers: readonly string[]): string {
  return headers
    .map((h) => normalizeHeaderText(h))
    .filter((h) => h.length > 0)
    .join('|')
}

function cellToString(cell: unknown): string {
  if (cell === null || cell === undefined) return ''
  return String(cell).trim()
}

function matchesAnyHint(normalized: string, hints: readonly string[]): boolean {
  if (!normalized) return false
  return hints.some((hint) => normalized === hint || normalized.includes(hint))
}

export function detectHeaderRow(rows: readonly (readonly unknown[])[]): number {
  const limit = Math.min(rows.length, 25)
  let bestRow = 0
  let bestScore = -1

  for (let i = 0; i < limit; i++) {
    const row = rows[i] ?? []
    const cells = row.map(cellToString).filter((s) => s.length > 0)
    if (cells.length < 2) continue

    let score = 0
    for (const c of cells) {
      const norm = normalizeHeaderText(c)
      if (!norm || /^\d+$/.test(norm)) continue
      if (
        matchesAnyHint(norm, DATE_HINTS) ||
        matchesAnyHint(norm, DESC_HINTS) ||
        matchesAnyHint(norm, DEBIT_HINTS) ||
        matchesAnyHint(norm, CREDIT_HINTS) ||
        matchesAnyHint(norm, AMOUNT_HINTS) ||
        matchesAnyHint(norm, REF_HINTS) ||
        matchesAnyHint(norm, EXTRA_HEADER_HINTS)
      ) {
        score += 3
      } else if (/[a-z]/.test(norm)) {
        score += 1
      }
    }

    if (score > bestScore) {
      bestScore = score
      bestRow = i
    }
  }

  return bestRow
}

export function getHeaderColumns(rows: readonly (readonly unknown[])[], headerRow: number): string[] {
  const row = rows[headerRow] ?? []
  const out: string[] = []
  const seen = new Map<string, number>()

  for (let i = 0; i < row.length; i++) {
    const raw = cellToString(row[i])
    if (!raw) continue
    const count = (seen.get(raw) ?? 0) + 1
    seen.set(raw, count)
    out.push(count === 1 ? raw : `${raw} (${count})`)
  }
  return out
}

function pickFirstMatchingColumn(columns: readonly string[], hints: readonly string[]): string | null {
  for (const hint of hints) {
    const exact = columns.find((col) => normalizeHeaderText(col) === hint)
    if (exact) return exact
  }
  for (const hint of hints) {
    const partial = columns.find((col) => normalizeHeaderText(col).includes(hint))
    if (partial) return partial
  }
  return null
}

function inferDateFormat(
  rows: readonly (readonly unknown[])[],
  headerRow: number,
  dateColIndex: number,
): SpreadsheetColumnMap['dateFormat'] {
  if (dateColIndex < 0) return 'DD/MM/YYYY'
  const limit = Math.min(rows.length, headerRow + 25)
  let sawIso = false
  let sawFirstOver12 = false
  let sawSecondOver12 = false

  for (let i = headerRow + 1; i < limit; i++) {
    const raw = cellToString(rows[i]?.[dateColIndex])
    if (!raw) continue
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(raw)) {
      sawIso = true
      continue
    }
    const m = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-]\d{2,4}/)
    if (m) {
      const a = Number(m[1])
      const b = Number(m[2])
      if (a > 12) sawFirstOver12 = true
      if (b > 12) sawSecondOver12 = true
    }
  }

  if (sawIso && !sawFirstOver12 && !sawSecondOver12) return 'YYYY-MM-DD'
  if (sawSecondOver12 && !sawFirstOver12) return 'MM/DD/YYYY'
  return 'DD/MM/YYYY'
}

export function suggestColumnMap(rows: readonly (readonly unknown[])[]): SpreadsheetColumnMap {
  const headerRow = detectHeaderRow(rows)
  const columns = getHeaderColumns(rows, headerRow)

  const dateColumn = pickFirstMatchingColumn(columns, DATE_HINTS) ?? columns[0] ?? ''
  const descriptionColumn =
    pickFirstMatchingColumn(columns, DESC_HINTS) ??
    columns.find((c) => c !== dateColumn) ??
    columns[0] ??
    ''

  const debitColumn = pickFirstMatchingColumn(columns, DEBIT_HINTS)
  const creditColumn = pickFirstMatchingColumn(columns, CREDIT_HINTS)
  const amountColumn =
    debitColumn && creditColumn ? null : (pickFirstMatchingColumn(columns, AMOUNT_HINTS) ?? null)
  const referenceColumn = pickFirstMatchingColumn(columns, REF_HINTS)

  const rawRow = rows[headerRow] ?? []
  const dateColIndex = rawRow.findIndex((c) => cellToString(c) === dateColumn)
  const dateFormat = inferDateFormat(rows, headerRow, dateColIndex)

  return {
    headerRow,
    dateColumn,
    descriptionColumn,
    amountColumn,
    debitColumn: debitColumn && creditColumn ? debitColumn : null,
    creditColumn: debitColumn && creditColumn ? creditColumn : null,
    referenceColumn,
    dateFormat,
  }
}

function roundDecimalToTwoPlaces(intPart: string, fracPart: string): string {
  const cleanInt = intPart.replace(/^0+/, '') || '0'
  if (fracPart.length === 0) return `${cleanInt}.00`
  if (fracPart.length === 1) return `${cleanInt}.${fracPart}0`
  if (fracPart.length === 2) return `${cleanInt}.${fracPart}`

  const third = fracPart.charCodeAt(2) - 48
  const digits = `${cleanInt}${fracPart.slice(0, 2)}`.split('').map((ch) => ch.charCodeAt(0) - 48)
  if (third >= 5) {
    let carry = 1
    for (let i = digits.length - 1; i >= 0 && carry > 0; i--) {
      const next = digits[i] + carry
      if (next >= 10) {
        digits[i] = 0
        carry = 1
      } else {
        digits[i] = next
        carry = 0
      }
    }
    if (carry > 0) digits.unshift(1)
  }
  const all = digits.join('')
  const split = all.length - 2
  const outInt = (split > 0 ? all.slice(0, split) : '0').replace(/^0+/, '') || '0'
  const outFrac = all.slice(Math.max(0, split)).padStart(2, '0')
  return `${outInt}.${outFrac}`
}

/** Parses numbers and decimal strings purely via string manipulation (zero float money math). */
export function parseDecimalString(raw: unknown): { sign: -1 | 1; positiveDecimal: string } | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null
    return parseDecimalString(String(raw))
  }

  let text = String(raw).trim()
  if (!text) return null

  let sign: -1 | 1 = 1
  if (text.startsWith('(') && text.endsWith(')')) {
    sign = -1
    text = text.slice(1, -1).trim()
  }

  // Strip currency codes and symbols commonly exported by DR banks.
  text = text.replace(/\b(DOP|USD|RD\$|US\$)\b/gi, '').replace(/[RDUS\$\s]/gi, '')
  if (text.startsWith('-')) {
    sign = -1
    text = text.slice(1)
  } else if (text.startsWith('+')) {
    text = text.slice(1)
  } else if (text.endsWith('-')) {
    sign = -1
    text = text.slice(0, -1)
  }

  if (!text || !/\d/.test(text) || /[^0-9.,]/.test(text)) return null

  const lastComma = text.lastIndexOf(',')
  const lastDot = text.lastIndexOf('.')

  let normalized = text
  if (lastComma >= 0 && lastDot >= 0) {
    if (lastDot > lastComma) {
      normalized = text.replace(/,/g, '')
    } else {
      normalized = text.replace(/\./g, '').replace(',', '.')
    }
  } else if (lastComma >= 0) {
    if (/^\d{1,3}(,\d{3})+$/.test(text)) {
      normalized = text.replace(/,/g, '')
    } else if (/^\d+(,\d{1,2})$/.test(text)) {
      normalized = text.replace(',', '.')
    } else {
      normalized = text.replace(/,/g, '')
    }
  } else if (lastDot >= 0) {
    if (/^\d{1,3}(\.\d{3}){2,}$/.test(text)) {
      normalized = text.replace(/\./g, '')
    }
  }

  const parts = normalized.split('.')
  if (parts.length > 2) return null
  const intPart = parts[0] || '0'
  const fracPart = parts[1] ?? ''
  if (!/^\d+$/.test(intPart) || (fracPart && !/^\d+$/.test(fracPart))) return null

  return {
    sign,
    positiveDecimal: roundDecimalToTwoPlaces(intPart, fracPart),
  }
}

function formatValidUtcDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const dt = new Date(Date.UTC(year, month - 1, day))
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseSpreadsheetDate(
  raw: unknown,
  preferredFormat: SpreadsheetColumnMap['dateFormat'] = 'DD/MM/YYYY',
): string | null {
  if (raw === null || raw === undefined) return null

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 1000 || raw > 100000) return null
    const ms = Date.UTC(1899, 11, 30) + Math.trunc(raw) * 86_400_000
    const dt = new Date(ms)
    return formatValidUtcDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
  }

  const text = String(raw).trim()
  if (!text) return null

  // Pure numeric Excel serial encoded as text
  if (/^\d{5}(?:\.\d+)?$/.test(text)) {
    const serial = Number(text)
    if (serial > 1000 && serial < 100000) {
      return parseSpreadsheetDate(serial, preferredFormat)
    }
  }

  const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/)
  if (isoMatch) {
    return formatValidUtcDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]))
  }

  const slashMatch = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})(?:\s.*)?$/)
  if (slashMatch) {
    const first = Number(slashMatch[1])
    const second = Number(slashMatch[2])
    const rawYear = Number(slashMatch[3])
    const year = slashMatch[3].length === 2 ? 2000 + rawYear : rawYear

    if (preferredFormat === 'MM/DD/YYYY') {
      return formatValidUtcDate(year, first, second)
    }
    return formatValidUtcDate(year, second, first)
  }

  return null
}

function resolveColumnIndexMap(
  rows: readonly (readonly unknown[])[],
  headerRow: number,
): Map<string, number> {
  const row = rows[headerRow] ?? []
  const map = new Map<string, number>()
  const seen = new Map<string, number>()

  for (let i = 0; i < row.length; i++) {
    const raw = cellToString(row[i])
    if (!raw) continue
    const count = (seen.get(raw) ?? 0) + 1
    seen.set(raw, count)
    const label = count === 1 ? raw : `${raw} (${count})`
    map.set(label, i)
  }
  return map
}

export function buildNormalizedStatementFromGrid(params: {
  rows: readonly (readonly unknown[])[]
  map: SpreadsheetColumnMap
  sourceFormat: StatementSourceFormat
  currency: StatementCurrency
  accountId?: string | null
}): SpreadsheetBuildResult {
  const { rows, map, sourceFormat, currency, accountId = null } = params
  const colIndexes = resolveColumnIndexMap(rows, map.headerRow)

  const dateIdx = colIndexes.get(map.dateColumn) ?? -1
  const descIdx = colIndexes.get(map.descriptionColumn) ?? -1
  const singleIdx = map.amountColumn ? (colIndexes.get(map.amountColumn) ?? -1) : -1
  const debitIdx = map.debitColumn ? (colIndexes.get(map.debitColumn) ?? -1) : -1
  const creditIdx = map.creditColumn ? (colIndexes.get(map.creditColumn) ?? -1) : -1
  const refIdx = map.referenceColumn ? (colIndexes.get(map.referenceColumn) ?? -1) : -1

  const lines: StatementLine[] = []
  const skippedRows: SkippedSpreadsheetRow[] = []

  for (let r = map.headerRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? []
    const hasAnyValue = row.some((c) => cellToString(c).length > 0)
    if (!hasAnyValue) continue

    const rawDateVal = dateIdx >= 0 ? row[dateIdx] : undefined
    const rawDescVal = descIdx >= 0 ? row[descIdx] : undefined
    const rawDateText = cellToString(rawDateVal)
    const description = cellToString(rawDescVal)

    const isoDate = parseSpreadsheetDate(rawDateVal, map.dateFormat ?? 'DD/MM/YYYY')
    if (!isoDate) {
      skippedRows.push({
        rowNumber: r + 1,
        reason: 'invalid_date',
        rawDate: rawDateText,
        rawDescription: description,
      })
      continue
    }

    let amount: string | null = null
    let direction: StatementDirection | null = null

    if (debitIdx >= 0 || creditIdx >= 0) {
      const debitParsed = debitIdx >= 0 ? parseDecimalString(row[debitIdx]) : null
      const creditParsed = creditIdx >= 0 ? parseDecimalString(row[creditIdx]) : null
      const hasDebit = debitParsed !== null && debitParsed.positiveDecimal !== '0.00'
      const hasCredit = creditParsed !== null && creditParsed.positiveDecimal !== '0.00'

      if (hasDebit && !hasCredit) {
        amount = debitParsed!.positiveDecimal
        direction = 'debit'
      } else if (hasCredit && !hasDebit) {
        amount = creditParsed!.positiveDecimal
        direction = 'credit'
      }
    } else if (singleIdx >= 0) {
      const parsed = parseDecimalString(row[singleIdx])
      if (parsed && parsed.positiveDecimal !== '0.00') {
        amount = parsed.positiveDecimal
        direction = parsed.sign < 0 ? 'debit' : 'credit'
      }
    }

    if (!amount || !direction) {
      skippedRows.push({
        rowNumber: r + 1,
        reason: 'invalid_amount',
        rawDate: rawDateText,
        rawDescription: description,
      })
      continue
    }

    const finalDesc = description || '-'
    const refText = refIdx >= 0 ? cellToString(row[refIdx]) : ''

    lines.push({
      index: lines.length,
      date: isoDate,
      amount,
      direction,
      description: finalDesc,
      reference: refText || null,
    })
  }

  if (lines.length === 0) {
    return {
      statement: null,
      lines: [],
      skippedRows,
      validCount: 0,
      periodStart: null,
      periodEnd: null,
    }
  }

  let periodStart = lines[0].date
  let periodEnd = lines[0].date
  for (const line of lines) {
    if (line.date < periodStart) periodStart = line.date
    if (line.date > periodEnd) periodEnd = line.date
  }

  return {
    statement: {
      sourceFormat,
      accountId,
      currency,
      periodStart,
      periodEnd,
      openingBalance: null,
      closingBalance: null,
      lines,
    },
    lines,
    skippedRows,
    validCount: lines.length,
    periodStart,
    periodEnd,
  }
}
