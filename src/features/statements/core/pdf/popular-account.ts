import type { NormalizedStatement, StatementCurrency, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import { amountCents, checkTotals, parseAmount, parseDayMonthInPeriod, parseSpanishDate, signedAmount, sumCents } from './values.ts'

/**
 * Banco Popular account statement (PDF with a password: the holder's document number). The issue
 * date ("9 de diciembre de 2026"), "INFORMACIÓN SOBRE SU ESTADO DE CUENTA" with the product and
 * its account number, a summary (BALANCE ANTERIOR, + DEPÓSITOS Y OTROS CRÉDITOS, - CHEQUES Y OTRO
 * DÉBITOS, + INTERÉS PAGADO, - INTERÉS CARGADO, BALANCE AL CORTE), then the movements: entry date
 * and transaction date ("05NOV"), detail, and the amount in its DÉBITO or CRÉDITO column (debits
 * printed negative), with the running BALANCE. The table opens with BALANCE ANTERIOR and closes
 * with "BALANCE AL CORTE" on the cutoff day.
 */

const COMPACT_DATE = /^\d{1,2}[a-záéíóú]{3}$/i

export function isPopularAccount(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /BPDO|TELEBANCO POPULAR/i.test(text) && /BALANCE ANTERIOR/i.test(text) && /BALANCE AL CORTE/i.test(text)
}

/** The day after a YYYY-MM-DD date: the opening balance is the one at the end of its day. */
function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

const lastCell = (row: PdfRow) => row.cells[row.cells.length - 1]?.text ?? ''

export function readPopularAccount(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  let issued: string | null = null
  let last4: string | null = null
  let currency: StatementCurrency | null = null
  let inInfo = false
  const summary: { opening?: string | null; deposits?: string | null; withdrawals?: string | null; interestPaid?: string | null; interestCharged?: string | null; closing?: string | null } = {}
  // Column left edges from the table header (DÉBITO, CRÉDITO, BALANCE): amounts are right-aligned
  // inside them, so a figure belongs to the last header it starts after.
  let columns: { detail: number; debit: number; credit: number; balance: number } | null = null
  let openingDate: string | null = null
  let cutoffRaw: string | null = null
  let done = false
  const movementRows: PdfRow[] = []

  for (const row of rows) {
    if (row.cells.length === 0) continue
    const text = rowText(row)
    const first = row.cells[0].text

    if (!issued) {
      // "9 de diciembre de 2026": the shared parser reads "9 diciembre 2026".
      const d = row.cells.map((c) => parseSpanishDate(c.text.replace(/\s+de\s+/gi, ' '))).find(Boolean)
      if (d) issued = d
    }
    if (!currency) {
      const cur = text.match(/\b(RD|US)\$/)
      if (cur && /MONTO|D[ÉE]BITO|CR[ÉE]DITO/i.test(text)) currency = cur[1] === 'US' ? 'USD' : 'DOP'
    }
    if (/INFORMACI[ÓO]N SOBRE SU ESTADO DE CUENTA/i.test(text)) {
      inInfo = true
      continue
    }
    if (inInfo && !last4) {
      const number = row.cells.find((c) => /^\d{6,}$/.test(c.text))
      if (number) {
        last4 = number.text.slice(-4)
        inInfo = false
      }
    }

    // Summary block (before the movements table).
    if (!columns) {
      if (/^BALANCE ANTERIOR$/i.test(first)) summary.opening = signedAmount(lastCell(row))
      else if (/DEP[ÓO]SITOS Y OTROS CR[ÉE]DITOS/i.test(first)) summary.deposits = parseAmount(lastCell(row))?.amount ?? null
      else if (/CHEQUES Y OTROS? D[ÉE]BITOS/i.test(first)) summary.withdrawals = parseAmount(lastCell(row))?.amount ?? null
      else if (/INTER[ÉE]S PAGADO/i.test(first)) summary.interestPaid = parseAmount(lastCell(row))?.amount ?? null
      else if (/INTER[ÉE]S CARGADO/i.test(first)) summary.interestCharged = parseAmount(lastCell(row))?.amount ?? null
      else if (/^BALANCE AL CORTE$/i.test(first)) summary.closing = signedAmount(lastCell(row))
      const header = (re: RegExp) => row.cells.find((c) => re.test(c.text))?.x
      const detail = header(/^DETALLE$/i)
      const debit = header(/^D[ÉE]BITO/i)
      const credit = header(/^CR[ÉE]DITO/i)
      const balance = header(/^BALANCE/i)
      if (detail !== undefined && debit !== undefined && credit !== undefined && balance !== undefined) {
        columns = { detail, debit, credit, balance }
      }
      continue
    }

    if (done || !COMPACT_DATE.test(first)) continue
    if (/BALANCE ANTERIOR/i.test(text)) {
      openingDate = first
      continue
    }
    if (/BALANCE\s+AL\s+CORTE/i.test(text)) {
      cutoffRaw = first
      done = true
      continue
    }
    movementRows.push(row)
  }

  if (!issued || !cutoffRaw || !columns || summary.opening == null || summary.closing == null) return []
  const periodEnd = parseDayMonthInPeriod(cutoffRaw, issued)
  if (!periodEnd) return []
  const openingDay = openingDate ? parseDayMonthInPeriod(openingDate, periodEnd) : null
  const periodStart = openingDay ? nextDay(openingDay) : periodEnd

  const cols = columns
  const lines: StatementLine[] = []
  for (const row of movementRows) {
    const date = parseDayMonthInPeriod(row.cells[0].text, periodEnd)
    const figures = row.cells.filter((c) => c.x >= cols.debit - 20 && parseAmount(c.text))
    const debitCell = figures.find((c) => c.x < cols.credit)
    const creditCell = figures.find((c) => c.x >= cols.credit && c.x < cols.balance)
    const amountCell = debitCell ?? creditCell
    const amount = amountCell ? parseAmount(amountCell.text) : null
    if (!date || !amountCell || !amount || (debitCell && creditCell)) {
      warnings.push(`unreadable_line:${rowText(row)}`)
      continue
    }
    lines.push({
      index: lines.length,
      date,
      amount: amount.amount,
      direction: amountCell === debitCell ? 'debit' : 'credit',
      description: row.cells
        .filter((c) => c.x >= cols.detail - 100 && c.x < cols.debit - 20 && !COMPACT_DATE.test(c.text))
        .map((c) => c.text)
        .join(' ')
        .trim(),
      reference: null,
    })
  }

  const reconciles = checkTotals({ opening: summary.opening, closing: summary.closing, lines, product: 'account' })
  if (!reconciles) warnings.push('totals_mismatch')
  // The printed totals: credits are deposits plus interest paid, debits are withdrawals plus
  // interest charged (each of them a line of the table when it is not zero).
  const cents = (v: string | null | undefined) => (v ? amountCents(v) : BigInt(0))
  if (summary.deposits != null && sumCents(lines, 'credit') !== cents(summary.deposits) + cents(summary.interestPaid)) warnings.push('summary_mismatch')
  if (summary.withdrawals != null && sumCents(lines, 'debit') !== cents(summary.withdrawals) + cents(summary.interestCharged)) warnings.push('summary_mismatch')

  return [
    {
      sourceFormat: 'pdf',
      bankId: 'popular',
      product: 'account',
      last4,
      currency: currency ?? 'DOP',
      periodStart,
      periodEnd,
      openingBalance: summary.opening,
      closingBalance: summary.closing,
      cardStatement: null,
      lines,
      confidence: reconciles && !warnings.includes('summary_mismatch') && last4 && currency ? 0.95 : 0.6,
      warnings,
    },
  ]
}
