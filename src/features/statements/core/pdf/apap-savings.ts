import type { NormalizedStatement, StatementCurrency, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import { parseAmount, parseDayMonthYear, periodStartFor } from './values.ts'

/**
 * APAP savings account statement (PDF with a password): a header with the masked account number,
 * currency, available balance and cut-off date, then one row per movement with its transaction
 * date, posting date, reference, concept and the amount in the "Débito" or "Crédito" column. It
 * prints no opening balance, so the lines cannot be checked against it.
 */

export function isApapSavings(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /ESTADO DE CUENTA DE AHORRO/i.test(text) && /Fecha de entrada/i.test(text) && /N[uú]mero de referencia/i.test(text)
}

/** The cell of a values row closest to a header label's position. */
function under(row: PdfRow, x: number | undefined, tolerance = 45): string | null {
  if (x === undefined) return null
  let best: { d: number; text: string } | null = null
  for (const c of row.cells) {
    const d = Math.abs(c.x - x)
    if (d <= tolerance && (!best || d < best.d)) best = { d, text: c.text }
  }
  return best?.text ?? null
}

export function readApapSavings(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  let headerX: Record<string, number> | null = null
  let last4: string | null = null
  let currency: StatementCurrency | null = null
  let closing: string | null = null
  let cutoff: string | null = null
  let debitX: number | null = null
  let creditX: number | null = null
  const lines: StatementLine[] = []

  for (const row of rows) {
    const text = rowText(row)

    if (!headerX && /Balance Disponible/i.test(text) && /Fecha de Corte/i.test(text)) {
      headerX = {}
      for (const c of row.cells) {
        // The first "Número de Cuenta" is the account; the second one is its regional number.
        if (/^N[uú]mero de Cuenta$/i.test(c.text) && headerX.account === undefined) headerX.account = c.x
        if (/^Moneda$/i.test(c.text)) headerX.currency = c.x
        if (/^Balance Disponible$/i.test(c.text)) headerX.balance = c.x
        if (/^Fecha de Corte$/i.test(c.text)) headerX.cutoff = c.x
      }
      continue
    }
    if (headerX && !cutoff && row.cells.some((c) => parseDayMonthYear(c.text))) {
      last4 = (under(row, headerX.account) ?? '').replace(/\D/g, '').slice(-4) || null
      const cur = under(row, headerX.currency)
      currency = cur === 'DOP' || cur === 'USD' ? cur : null
      const balance = under(row, headerX.balance, 60)
      closing = balance ? (parseAmount(balance)?.negative ? `-${parseAmount(balance)!.amount}` : parseAmount(balance)?.amount ?? null) : null
      cutoff = parseDayMonthYear(under(row, headerX.cutoff) ?? '')
      continue
    }

    if (/D[eé]bito/i.test(text) && /Cr[eé]dito/i.test(text) && /Concepto/i.test(text)) {
      debitX = row.cells.find((c) => /^D[eé]bito$/i.test(c.text))?.x ?? null
      creditX = row.cells.find((c) => /^Cr[eé]dito$/i.test(c.text))?.x ?? null
      continue
    }
    if (debitX === null || creditX === null) continue

    const date = parseDayMonthYear(row.cells[0]?.text ?? '')
    if (date && row.cells.length >= 4 && parseDayMonthYear(row.cells[1].text)) {
      const amountCell = row.cells[row.cells.length - 1]
      const amount = parseAmount(amountCell.text)
      if (!amount) {
        warnings.push(`unreadable_line:${text}`)
        continue
      }
      const credit = Math.abs(amountCell.x - creditX) < Math.abs(amountCell.x - debitX)
      lines.push({
        index: lines.length,
        date,
        amount: amount.amount,
        direction: credit ? 'credit' : 'debit',
        description: row.cells.slice(3, -1).map((c) => c.text).join(' ').trim(),
        reference: row.cells[2].text,
      })
    }
  }

  if (!cutoff || closing === null) return []
  if (!last4) warnings.push('no_account_number')
  // Only the closing balance is printed: nothing to check the lines against.
  warnings.push('no_opening_balance')
  const earliest = lines.reduce((min, l) => (l.date < min ? l.date : min), periodStartFor(cutoff))

  return [
    {
      sourceFormat: 'pdf',
      bankId: 'apap',
      product: 'account',
      last4,
      currency: currency ?? 'DOP',
      periodStart: earliest,
      periodEnd: cutoff,
      openingBalance: null,
      closingBalance: closing,
      cardStatement: null,
      lines,
      confidence: last4 && currency ? 0.8 : 0.6,
      warnings,
    },
  ]
}
