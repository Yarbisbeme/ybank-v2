import type { NormalizedStatement, StatementCurrency, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import { amountCents, checkTotals, parseAmount, parseCompactDate, parseDayMonthInPeriod, signedAmount, sumCents } from './values.ts'

/**
 * Scotiabank checking or savings account statement (several pages, no password): account number,
 * "Periodo de Estado: 31OCT26 a 30NOV26", a summary with total deposits and withdrawals, then the
 * movements between "Balance Inicial" and "Balance Final". Each movement prints its amount with
 * its sign at the end ("RD$ 18,350.00 -"), sometimes its running balance, and detail lines under
 * it. The left and right margins carry vertical text, ignored here.
 */

const LEFT_MARGIN = 40
const RIGHT_MARGIN = 555
const MOVEMENT_DATE = /^\d{1,2}[a-záéíóú]{3}$/i
const SIGNED_AMOUNT = /^((?:RD|US)\$)\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([+-])$/i

export function isScotiabankAccount(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /scotiabank\.com\/do|Bank of Nova Scotia/i.test(text) && /Periodo de Estado/i.test(text) && /Balance Inicial/i.test(text)
}

function body(row: PdfRow): PdfRow {
  return { ...row, cells: row.cells.filter((c) => c.x >= LEFT_MARGIN && c.x < RIGHT_MARGIN) }
}

/** A detail line worth keeping in the description: words, not references or card numbers. */
function readableDetail(text: string): boolean {
  return /[a-záéíóúñ]{3}/i.test(text) && !/\d{6,}/.test(text) && !/^Para \d/i.test(text)
}

export function readScotiabankAccount(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  let last4: string | null = null
  let currency: StatementCurrency | null = null
  let period: { start: string; end: string } | null = null
  let opening: string | null = null
  let closing: string | null = null
  let deposits: string | null = null
  let withdrawals: string | null = null
  let inMovements = false
  let done = false
  let lastMovementRow: PdfRow | null = null
  let detailLines = 0
  const lines: StatementLine[] = []

  for (const raw of rows) {
    const row = body(raw)
    if (row.cells.length === 0) continue
    const text = rowText(row)

    for (let i = 0; i < row.cells.length; i++) {
      const cell = row.cells[i]
      const next = row.cells[i + 1]?.text ?? ''
      if (/^N[uú]mero de cuenta:$/i.test(cell.text) && !last4) last4 = next.replace(/\D/g, '').slice(-4) || null
      if (/^Periodo de Estado:$/i.test(cell.text) && !period) {
        const m = next.match(/^(\S+)\s+a\s+(\S+)$/i)
        const start = m ? parseCompactDate(m[1]) : null
        const end = m ? parseCompactDate(m[2]) : null
        if (start && end) period = { start, end }
      }
      const cur = cell.text.match(/-\s*(DOP|USD)\s*$/)
      if (cur && !currency) currency = cur[1] as StatementCurrency
      if (/^Dep[oó]sitos$/i.test(cell.text) && deposits === null) deposits = parseAmount(next)?.amount ?? null
      if (/^Retiros$/i.test(cell.text) && withdrawals === null) withdrawals = parseAmount(next)?.amount ?? null
    }

    if (done) continue
    if (/^Balance Inicial$/i.test(row.cells[0].text) || row.cells.some((c) => /^Balance Inicial$/i.test(c.text))) {
      opening = signedAmount(row.cells[row.cells.length - 1].text)
      inMovements = true
      continue
    }
    if (!inMovements) continue
    if (row.cells.some((c) => /^Balance Final$/i.test(c.text))) {
      closing = signedAmount(row.cells[row.cells.length - 1].text)
      done = true
      continue
    }

    const first = row.cells[0]
    if (MOVEMENT_DATE.test(first.text) && period) {
      const amountCell = row.cells.find((c) => SIGNED_AMOUNT.test(c.text))
      const date = parseDayMonthInPeriod(first.text, period.end)
      const m = amountCell?.text.match(SIGNED_AMOUNT)
      const amount = m ? parseAmount(`${m[1]}${m[2]}`) : null
      if (!amountCell || !m || !amount || !date) {
        warnings.push(`unreadable_line:${text}`)
        continue
      }
      lines.push({
        index: lines.length,
        date,
        amount: amount.amount,
        direction: m[3] === '+' ? 'credit' : 'debit',
        description: row.cells
          .filter((c) => c !== first && c.x < amountCell.x)
          .map((c) => c.text)
          .join(' ')
          .trim(),
        reference: null,
      })
      lastMovementRow = row
      detailLines = 0
      continue
    }

    // The first readable detail line right under a movement (who paid, where): repeated page
    // headers are far from it, references and card numbers are left out.
    const previous = lines[lines.length - 1]
    if (previous && lastMovementRow && row.page === lastMovementRow.page && lastMovementRow.y - row.y <= 16) {
      if (detailLines === 0 && readableDetail(text)) previous.description = `${previous.description} · ${text}`
      detailLines++
      lastMovementRow = row
    }
  }

  if (!period || opening === null || closing === null) return []

  const reconciles = checkTotals({ opening, closing, lines, product: 'account' })
  if (!reconciles) warnings.push('totals_mismatch')
  // The summary's totals must match the lines too (a line read with the wrong sign would still
  // reconcile against the balance only if another one is wrong the opposite way).
  if (deposits !== null && sumCents(lines, 'credit') !== amountCents(deposits)) warnings.push('summary_mismatch')
  if (withdrawals !== null && sumCents(lines, 'debit') !== amountCents(withdrawals)) warnings.push('summary_mismatch')

  return [
    {
      sourceFormat: 'pdf',
      bankId: 'scotiabank',
      product: 'account',
      last4,
      currency: currency ?? 'DOP',
      periodStart: period.start,
      periodEnd: period.end,
      openingBalance: opening,
      closingBalance: closing,
      cardStatement: null,
      lines,
      confidence: reconciles && !warnings.includes('summary_mismatch') && last4 && currency ? 0.95 : 0.6,
      warnings,
    },
  ]
}
