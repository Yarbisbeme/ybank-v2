import type { NormalizedStatement, StatementCurrency, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import {
  amountCents,
  checkTotals,
  periodStartFor,
  parseAmount,
  parseDayMonthYear,
  parseIsoDate,
  signedAmount,
  sumCents,
} from './values.ts'

/**
 * BHD savings account statement (PDF with a password). The right column stacks labels and their
 * values: account number, regional number, currency ("RD$"), cut-off date (2026-08-31), opening
 * balance, cheques in transit, then the closing balance. The movements table has Fecha, Ref.,
 * Detalles, Débitos, Créditos and Balance columns, and ends with the count and total of debits and
 * credits.
 *
 * The only sample so far had no movements: the movement rows are read by their columns, and the
 * printed totals check them, so a layout we have not seen ends in a warning, never in a silent
 * mistake.
 */

const RIGHT_COLUMN = 440

export function isBhdSavings(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /Banco M[uú]ltiple BHD|verificador\.bhd\.com\.do/i.test(text) && /Fecha de corte/i.test(text) && /Balance inicial/i.test(text)
}

function parseDate(raw: string): string | null {
  return parseIsoDate(raw) ?? parseDayMonthYear(raw) ?? parseDayMonthYear(raw.replace(/-/g, '/'))
}

export function readBhdSavings(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  const values: { label: string; value: string }[] = []
  let pending: string | null = null
  let header: { debit: number; credit: number; balance: number; ref: number } | null = null
  const totals: { debits: string | null; credits: string | null } = { debits: null, credits: null }
  const lines: StatementLine[] = []

  for (const row of rows) {
    const text = rowText(row)
    const right = row.cells.filter((c) => c.x >= RIGHT_COLUMN)

    // Right column: a label row, then its value; values with no label of their own keep coming.
    if (!header && right.length === 1) {
      const cell = right[0].text
      if (/^(N[uú]mero de cuenta( regional)?|Moneda|Fecha de corte|Balance inicial|Cheques en tr[aá]nsito|Balance (final|disponible))$/i.test(cell)) {
        pending = cell.toLowerCase()
      } else {
        values.push({ label: pending ?? 'unlabelled', value: cell })
        pending = null
      }
    }

    if (/^Fecha\b/i.test(row.cells[0]?.text ?? '') && /D[eé]bitos/i.test(text) && /Cr[eé]ditos/i.test(text)) {
      const at = (re: RegExp) => row.cells.find((c) => re.test(c.text))?.x ?? NaN
      header = { ref: at(/^Ref\.?$/i), debit: at(/^D[eé]bitos$/i), credit: at(/^Cr[eé]ditos$/i), balance: at(/^Balance$/i) }
      continue
    }
    if (!header) continue

    if (/\bDEBITOS\b/i.test(text)) totals.debits = parseAmount(row.cells[row.cells.length - 1].text)?.amount ?? null
    if (/\bCREDITOS\b/i.test(text)) totals.credits = parseAmount(row.cells[row.cells.length - 1].text)?.amount ?? null

    const date = parseDate(row.cells[0]?.text ?? '')
    if (!date) continue
    // Amounts by their column: the one nearest Débitos or Créditos, never the running balance.
    let amount: { amount: string; direction: 'debit' | 'credit'; x: number } | null = null
    for (const c of row.cells.slice(1)) {
      const parsed = parseAmount(c.text)
      if (!parsed || parsed.amount === '0.00') continue
      const d = { debit: Math.abs(c.x - header.debit), credit: Math.abs(c.x - header.credit), balance: Math.abs(c.x - header.balance) }
      if (d.balance < d.debit && d.balance < d.credit) continue
      amount = { amount: parsed.amount, direction: d.credit < d.debit ? 'credit' : 'debit', x: c.x }
    }
    if (!amount) {
      warnings.push(`unreadable_line:${text}`)
      continue
    }
    const refCell = row.cells.find((c) => Math.abs(c.x - header!.ref) <= 25)
    lines.push({
      index: lines.length,
      date,
      amount: amount.amount,
      direction: amount.direction,
      description: row.cells
        .filter((c) => c !== row.cells[0] && c !== refCell && c.x < Math.min(header!.debit, header!.credit) - 20)
        .map((c) => c.text)
        .join(' ')
        .trim(),
      reference: refCell?.text ?? null,
    })
  }

  const find = (re: RegExp) => values.find((v) => re.test(v.label))?.value ?? null
  const cutoff = parseDate(find(/fecha de corte/) ?? '')
  const opening = signedAmount(find(/balance inicial/) ?? '')
  // The closing balance: labelled, or the amount that follows "cheques en tránsito" in the column.
  const transitIndex = values.findIndex((v) => /cheques/.test(v.label))
  const closingRaw = find(/balance (final|disponible)/)
    ?? values.slice(transitIndex + 1).find((v) => v.label === 'unlabelled' && parseAmount(v.value))?.value
    ?? null
  const closing = closingRaw ? signedAmount(closingRaw) : null
  if (!cutoff || opening === null || closing === null) return []

  const currencyText = find(/moneda/) ?? ''
  const currency: StatementCurrency | null = /RD\$|DOP/i.test(currencyText) ? 'DOP' : /US\$|USD/i.test(currencyText) ? 'USD' : null
  const accountText = find(/regional/) ?? find(/n[uú]mero de cuenta/) ?? ''
  const last4 = accountText.replace(/\D/g, '').slice(-4) || null

  const reconciles = checkTotals({ opening, closing, lines, product: 'account' })
  if (!reconciles) warnings.push('totals_mismatch')
  if ((totals.debits !== null && sumCents(lines, 'debit') !== amountCents(totals.debits))
    || (totals.credits !== null && sumCents(lines, 'credit') !== amountCents(totals.credits))) {
    warnings.push('summary_mismatch')
  }

  return [
    {
      sourceFormat: 'pdf',
      bankId: 'bhd',
      product: 'account',
      last4,
      currency: currency ?? 'DOP',
      periodStart: periodStartFor(cutoff),
      periodEnd: cutoff,
      openingBalance: opening,
      closingBalance: closing,
      cardStatement: null,
      lines,
      confidence: reconciles && !warnings.includes('summary_mismatch') && last4 && currency ? 0.9 : 0.6,
      warnings,
    },
  ]
}
