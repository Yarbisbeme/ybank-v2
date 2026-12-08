import type { NormalizedStatement, StatementCurrency, StatementLine } from '../types.ts'
import { rowText, type PdfRow } from './text-rows.ts'
import {
  checkTotals,
  cycleStart,
  isAmount,
  parseAmount,
  parseDayMonthYear,
  signedAmount,
} from './values.ts'

/**
 * LAFISE credit card statement (one page): a summary row per currency (available, previous balance,
 * payments, charges, balance at cut-off), the movements grouped by currency, and the minimum payment
 * per currency at the bottom. A dual card gives one statement per currency with movements or a
 * balance.
 */

export function isLafiseCard(rows: readonly PdfRow[]): boolean {
  const text = rows.map(rowText).join('\n')
  return /lafise\.com/i.test(text) && /Fecha de corte/i.test(text) && /Balance al corte/i.test(text)
}

const CURRENCY_LABEL: Record<string, StatementCurrency> = { 'RD$': 'DOP', 'US$': 'USD' }

interface CurrencySummary {
  opening: string
  closing: string
}

export function readLafiseCard(rows: readonly PdfRow[]): NormalizedStatement[] {
  const warnings: string[] = []
  let last4: string | null = null
  let cutoff: string | null = null
  let due: string | null = null
  const summary = new Map<StatementCurrency, CurrencySummary>()
  const minimum = new Map<StatementCurrency, string>()
  const lines = new Map<StatementCurrency, StatementLine[]>()
  let section: StatementCurrency | null = null
  let afterDueHeader = false

  for (const row of rows) {
    const text = rowText(row)
    const first = row.cells[0]?.text ?? ''

    const cardCell = row.cells.find((c) => /^X{4,}\d{4}$/.test(c.text))
    if (!last4 && cardCell && /No\. de tarjeta/i.test(text)) last4 = cardCell.text.slice(-4)

    if (!cutoff && /Fecha de corte/i.test(text)) {
      cutoff = row.cells.map((c) => parseDayMonthYear(c.text)).find(Boolean) ?? null
    }
    if (/Pague antes del/i.test(text)) afterDueHeader = true

    // A due date printed alone on its row, under "Pague antes del".
    if (afterDueHeader && !due && row.cells.length === 1 && parseDayMonthYear(first)) {
      due = parseDayMonthYear(first)
    }

    if (/^Transacciones\s+(de|en)\s+D[oó]lares/i.test(text)) section = 'USD'
    else if (/^Transacciones\s+(de|en)\s+Pesos/i.test(text)) section = 'DOP'
    else if (/^\**Total transacciones/i.test(text)) section = null

    const currency = CURRENCY_LABEL[first]
    // Summary: currency + available, previous balance, payments, charges, balance at cut-off.
    if (currency && !summary.has(currency) && row.cells.length === 6 && row.cells.slice(1).every((c) => isAmount(c.text))) {
      summary.set(currency, {
        opening: signedAmount(row.cells[2].text)!,
        closing: signedAmount(row.cells[5].text)!,
      })
      continue
    }
    // Bottom table: currency, annual rate, "%", overdue instalments, overdue, minimum, ...
    const percent = row.cells.findIndex((c) => c.text === '%')
    if (currency && percent > 0 && row.cells.length >= percent + 4) {
      const value = parseAmount(row.cells[percent + 3].text)
      if (value) minimum.set(currency, value.amount)
      continue
    }

    // A movement: posted date, entry date, description, debit, credit.
    if (section && row.cells.length >= 5 && parseDayMonthYear(first) && parseDayMonthYear(row.cells[1].text)) {
      const debit = parseAmount(row.cells[row.cells.length - 2].text)
      const credit = parseAmount(row.cells[row.cells.length - 1].text)
      if (!debit || !credit) {
        warnings.push(`unreadable_line:${text}`)
        continue
      }
      const isDebit = debit.amount !== '0.00'
      const list = lines.get(section) ?? []
      list.push({
        index: list.length,
        date: parseDayMonthYear(first)!,
        amount: isDebit ? debit.amount : credit.amount,
        direction: isDebit ? 'debit' : 'credit',
        description: row.cells.slice(2, -2).map((c) => c.text).join(' ').trim(),
        reference: null,
      })
      lines.set(section, list)
    }
  }

  if (!cutoff || summary.size === 0) return []

  // A currency the card did not use (no movements, nothing owed) is no statement of its own.
  const used = [...summary.keys()].filter((c) => {
    const totals = summary.get(c)!
    return (lines.get(c)?.length ?? 0) > 0 || totals.opening !== '0.00' || totals.closing !== '0.00'
  })

  const statements: NormalizedStatement[] = []
  for (const currency of used) {
    const totals = summary.get(currency)!
    const own = lines.get(currency) ?? []
    const otherCurrency: StatementCurrency = currency === 'DOP' ? 'USD' : 'DOP'
    const other = used.includes(otherCurrency) ? otherCurrency : null
    const ownWarnings = [...warnings]
    const reconciles = checkTotals({ opening: totals.opening, closing: totals.closing, lines: own })
    if (!reconciles) ownWarnings.push('totals_mismatch')
    statements.push({
      sourceFormat: 'pdf',
      bankId: 'lafise',
      product: 'credit_card',
      last4,
      currency,
      periodStart: cycleStart(cutoff),
      periodEnd: cutoff,
      openingBalance: totals.opening,
      closingBalance: totals.closing,
      cardStatement: {
        cutoffDate: cutoff,
        dueDate: due,
        statementBalancePrimary: totals.closing,
        statementBalanceSecondary: other ? summary.get(other)!.closing : null,
        minimumPaymentPrimary: minimum.get(currency) ?? null,
        minimumPaymentSecondary: other ? (minimum.get(other) ?? null) : null,
        creditLimit: null,
      },
      lines: own,
      confidence: reconciles && last4 ? 0.95 : 0.6,
      warnings: ownWarnings,
    })
  }
  return statements
}
