import type { NormalizedStatement, StatementCurrency, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import {
  amountCents,
  amountFromCents,
  checkTotals,
  parseAmount,
  parseDayMonthYear,
  parseSpanishDate,
  signedAmount,
  sumCents,
  type ParsedAmount,
} from './values.ts'

/**
 * QIK savings account statement (several pages): "Cuenta en pesos/dólares", a calendar-month
 * period, a summary at its generation date, and newest-first movements with a signed amount and
 * running balance. The generation-date balance is not the period closing balance: the running
 * balance of the newest movement is. The opening balance is derived from the oldest movement.
 */

interface Movement extends StatementLine {
  balanceAfter: string
}

export function isQikSavings(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /qik\.com\.do|Qik Banco Digital/i.test(text)
    && /Cuenta en (pesos|d[oó]lares)/i.test(text)
    && /D[eé]bitos\s*\/\s*Cr[eé]ditos/i.test(text)
}

function monthPeriod(raw: string): { start: string; end: string } | null {
  const match = raw.trim().match(/^Per[ií]odo:\s+([a-záéíóú]+)\s+(\d{4})$/i)
  if (!match) return null
  const start = parseSpanishDate(`1 ${match[1]} ${match[2]}`)
  if (!start) return null
  const [year, month] = start.split('-').map(Number)
  const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  return { start, end }
}

/** The amount whose left edge is closest to its summary label. */
function nearbyAmount(row: PdfRow, x: number): ParsedAmount | null {
  let best: { distance: number; parsed: ParsedAmount } | null = null
  for (const cell of row.cells) {
    const parsed = parseAmount(cell.text)
    if (!parsed) continue
    const distance = Math.abs(cell.x - x)
    if (!best || distance < best.distance) best = { distance, parsed }
  }
  return best?.parsed ?? null
}

/** A balance can be negative (an overdrawn account): the sign the bank printed. */
function signedOf(parsed: ParsedAmount | null): string | null {
  if (!parsed) return null
  return parsed.negative && parsed.amount !== '0.00' ? `-${parsed.amount}` : parsed.amount
}

/** The day "Balance al 11-12-2026" (or "Balance al 11 de diciembre de 2026") belongs to. */
function generationDate(raw: string): string | null {
  const value = raw.replace(/^Balance al\s*/i, '').trim()
  if (!value) return null
  return parseDayMonthYear(value) ?? parseSpanishDate(value.replace(/\s+de\s+/gi, ' '))
}

export function readQikSavings(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  let period: { start: string; end: string } | null = null
  let last4: string | null = null
  let currency: StatementCurrency | null = null
  let summaryX: { balance: number | null; interest: number | null; credits: number | null; debits: number | null } | null = null
  let summaryHeader: PdfRow | null = null
  const summary: { balance?: string | null; balanceDate?: string | null; interest?: string | null; credits?: string | null; debits?: string | null } = {}
  let inMovements = false
  const movements: Movement[] = []

  for (const row of rows) {
    const text = rowText(row)
    if (!period) {
      const cell = row.cells.find((c) => /^Per[ií]odo:/i.test(c.text))
      if (cell) period = monthPeriod(cell.text)
    }
    if (!currency) {
      if (/Cuenta en pesos/i.test(text)) currency = 'DOP'
      else if (/Cuenta en d[oó]lares/i.test(text)) currency = 'USD'
    }
    if (!last4) {
      const account = text.match(/Cuenta en\s+(?:pesos|d[oó]lares)\s+(\d{4,})/i)
      if (account) last4 = account[1].slice(-4)
    }

    // The summary row names its figures ("Balance al 11-12-2026", "Rendimiento obtenido",
    // "Créditos", "Débitos"); the row below holds the amounts, each under its own label.
    if (!summaryX && /Rendimiento obtenido/i.test(text) && /Cr[eé]ditos/i.test(text) && /D[eé]bitos/i.test(text)) {
      const balance = row.cells.find((c) => /^Balance al\b/i.test(c.text))
      summaryX = {
        balance: balance?.x ?? null,
        interest: row.cells.find((c) => /^Rendimiento obtenido$/i.test(c.text))?.x ?? null,
        credits: row.cells.find((c) => /^Cr[eé]ditos$/i.test(c.text))?.x ?? null,
        debits: row.cells.find((c) => /^D[eé]bitos$/i.test(c.text))?.x ?? null,
      }
      summaryHeader = row
      if (balance) summary.balanceDate = generationDate(balance.text)
      continue
    }
    if (summaryX) {
      const amountOf = (x: number | null): ParsedAmount | null =>
        x === null ? null : nearbyAmount(row, x) ?? nearbyAmount(summaryHeader as PdfRow, x)
      summary.balance = signedOf(amountOf(summaryX.balance))
      summary.interest = amountOf(summaryX.interest)?.amount ?? null
      summary.credits = amountOf(summaryX.credits)?.amount ?? null
      summary.debits = amountOf(summaryX.debits)?.amount ?? null
      summaryX = null
      continue
    }

    if (/Fecha/i.test(text) && /Descripci[oó]n/i.test(text)
        && /D[eé]bitos\s*\/\s*Cr[eé]ditos/i.test(text) && /Balance/i.test(text)) {
      inMovements = true
      continue
    }
    if (!inMovements) continue

    const date = parseDayMonthYear(row.cells[0]?.text ?? '')
    if (!date || row.cells.length < 4) continue
    const amountCell = row.cells[row.cells.length - 2]
    const balanceCell = row.cells[row.cells.length - 1]
    const amount = parseAmount(amountCell.text)
    const balanceAfter = signedAmount(balanceCell.text)
    if (!amount || balanceAfter === null) {
      warnings.push(`unreadable_line:${text}`)
      continue
    }
    movements.push({
      index: movements.length,
      date,
      amount: amount.amount,
      direction: amount.negative ? 'debit' : 'credit',
      description: row.cells.slice(1, -2).map((c) => c.text).join(' ').trim(),
      reference: null,
      balanceAfter,
    })
  }

  // With no movements the only remaining balance is the generation-date one, which is not a
  // reliable period closing. Reject the statement rather than inventing opening and closing.
  if (!period || movements.length === 0) return []

  const lines: StatementLine[] = movements.map((movement) => ({
    index: movement.index,
    date: movement.date,
    amount: movement.amount,
    direction: movement.direction,
    description: movement.description,
    reference: movement.reference,
  }))
  const oldest = movements[movements.length - 1]
  const oldestDelta = amountCents(oldest.amount) * (oldest.direction === 'credit' ? BigInt(1) : BigInt(-1))
  const opening = amountFromCents(amountCents(oldest.balanceAfter) - oldestDelta)
  const closing = movements[0].balanceAfter

  // Check every printed running balance, not just the endpoints: a missed or mis-signed middle
  // movement must lower confidence instead of being hidden by the derived opening balance.
  let running = amountCents(opening)
  let runningMatches = true
  for (let i = movements.length - 1; i >= 0; i--) {
    const movement = movements[i]
    running += amountCents(movement.amount) * (movement.direction === 'credit' ? BigInt(1) : BigInt(-1))
    if (running !== amountCents(movement.balanceAfter)) runningMatches = false
  }
  const reconciles = runningMatches && checkTotals({ opening, closing, lines, product: 'account' })
  if (!reconciles) warnings.push('totals_mismatch')

  // The printed credits exclude interest earned: it is printed apart and has its own movement.
  const expectedCredits = summary.credits != null && summary.interest != null
    ? amountCents(summary.credits) + amountCents(summary.interest)
    : null
  const summaryMismatch = (expectedCredits !== null && sumCents(lines, 'credit') !== expectedCredits)
    || (summary.debits != null && sumCents(lines, 'debit') !== amountCents(summary.debits))
  if (summaryMismatch) warnings.push('summary_mismatch')
  if (!last4) warnings.push('no_account_number')

  return [
    {
      sourceFormat: 'pdf',
      bankId: 'qik',
      product: 'account',
      last4,
      currency: currency ?? 'DOP',
      periodStart: period.start,
      periodEnd: period.end,
      openingBalance: opening,
      closingBalance: closing,
      // What the bank shows at the generation date, not the period's closing balance.
      currentBalance: summary.balance ?? null,
      currentBalanceDate: summary.balanceDate ?? null,
      cardStatement: null,
      lines,
      confidence: warnings.length === 0 && last4 && currency ? 0.95 : 0.6,
      warnings,
    },
  ]
}
