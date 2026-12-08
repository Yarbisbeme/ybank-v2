import type { NormalizedStatement, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import {
  checkTotals,
  parseAmount,
  parseDayMonthYear,
  parseSpanishDate,
  parseSpanishPeriod,
  signedAmount,
} from './values.ts'

/**
 * QIK credit card statement (several pages, pesos): period, cut-off and approved limit at the top,
 * then balance at cut-off, minimum payment and previous balance, the due date, and the movements.
 * A payment or a cashback shows as "- RD$ X". Long descriptions continue on the next row.
 */

export function isQikCard(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /qik\.com\.do|Qik Banco Digital/i.test(text) && /Fecha de corte/i.test(text) && /Balance al corte/i.test(text)
}

function afterLabel(text: string, label: RegExp): string | null {
  const m = text.match(label)
  return m ? text.slice((m.index ?? 0) + m[0].length).trim() : null
}

export function readQikCard(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  let last4: string | null = null
  let period: { start: string; end: string } | null = null
  let cutoff: string | null = null
  let due: string | null = null
  let limit: string | null = null
  let opening: string | null = null
  let closing: string | null = null
  let minimum: string | null = null
  let expectSummaryValues = false
  let expectDueDate = false
  let inMovements = false
  let previousDescriptionX: number | null = null
  const lines: StatementLine[] = []

  for (const row of rows) {
    const text = rowText(row)

    for (const cell of row.cells) {
      const period_ = afterLabel(cell.text, /^Per[ií]odo:/i)
      if (period_ && !period) period = parseSpanishPeriod(period_)
      const cut = afterLabel(cell.text, /^Fecha de corte:/i)
      if (cut && !cutoff) cutoff = parseSpanishDate(cut)
      const lim = afterLabel(cell.text, /^L[ií]mite Aprobado:/i)
      if (lim && !limit) limit = parseAmount(lim)?.amount ?? null
      const card = cell.text.match(/^\*{4,}(\d{4})$/)
      if (card && !last4) last4 = card[1]
    }

    if (/Balance al corte/i.test(text) && /m[ií]nimo a pagar/i.test(text) && /anterior/i.test(text)) {
      expectSummaryValues = true
      continue
    }
    // Balance at cut-off, minimum payment, previous balance: the first row of three amounts after
    // their header (the due date's label sits between them).
    if (expectSummaryValues && row.cells.length === 3 && row.cells.every((c) => parseAmount(c.text))) {
      closing = signedAmount(row.cells[0].text)
      minimum = parseAmount(row.cells[1].text)!.amount
      opening = signedAmount(row.cells[2].text)
      expectSummaryValues = false
      continue
    }
    if (/Fecha L[ií]mite de Pago/i.test(text)) {
      expectDueDate = true
      continue
    }
    if (expectDueDate && row.cells.length === 1 && parseSpanishDate(row.cells[0].text)) {
      due = parseSpanishDate(row.cells[0].text)
      expectDueDate = false
      continue
    }

    if (/^Fecha\s+Entrada\s+Descripci[oó]n\s+Monto$/i.test(text)) {
      inMovements = true
      continue
    }
    if (/Informaci[oó]n Adicional/i.test(text)) inMovements = false
    if (!inMovements) continue

    const first = row.cells[0]?.text ?? ''
    if (row.cells.length >= 4 && parseDayMonthYear(first) && parseDayMonthYear(row.cells[1].text)) {
      const amountCell = row.cells[row.cells.length - 1].text
      const amount = parseAmount(amountCell)
      if (!amount) {
        warnings.push(`unreadable_line:${text}`)
        continue
      }
      if (/US\$/i.test(amountCell)) warnings.push('usd_line')
      lines.push({
        index: lines.length,
        date: parseDayMonthYear(first)!,
        amount: amount.amount,
        direction: amount.negative ? 'credit' : 'debit',
        description: row.cells.slice(2, -1).map((c) => c.text).join(' ').trim(),
        reference: null,
      })
      previousDescriptionX = row.cells[2].x
      continue
    }
    // The rest of the previous movement's description: a lone cell in the description column (page
    // footers start at the left margin).
    const previous = lines[lines.length - 1]
    if (previous && previousDescriptionX !== null && row.cells.length === 1
        && Math.abs(row.cells[0].x - previousDescriptionX) <= 8) {
      previous.description = `${previous.description} ${first}`.trim()
    }
  }

  if (!cutoff || closing === null || opening === null) return []

  const reconciles = checkTotals({ opening, closing, lines })
  if (!reconciles) warnings.push('totals_mismatch')
  return [
    {
      sourceFormat: 'pdf',
      bankId: 'qik',
      product: 'credit_card',
      last4,
      currency: 'DOP',
      periodStart: period?.start ?? cutoff,
      periodEnd: period?.end ?? cutoff,
      openingBalance: opening,
      closingBalance: closing,
      cardStatement: {
        cutoffDate: cutoff,
        dueDate: due,
        statementBalancePrimary: closing,
        statementBalanceSecondary: null,
        minimumPaymentPrimary: minimum,
        minimumPaymentSecondary: null,
        creditLimit: limit,
      },
      lines,
      confidence: reconciles && last4 && period ? 0.95 : 0.6,
      warnings,
    },
  ]
}
