import { describe, expect, it } from 'vitest'
import { LAFISE_DUAL, LAFISE_PESOS_ONLY, QIK_CARD } from './__fixtures__/statements.ts'
import { readPdfStatement } from './read-pdf-statement.ts'
import type { PdfTextItem } from './text-rows.ts'

function read(items: PdfTextItem[]) {
  const result = readPdfStatement(items)
  if (!result.ok) throw new Error(`not read: ${result.reason}`)
  return result
}

describe('LAFISE credit card statement', () => {
  it('gives one statement per currency, each adding up to the balance at cut-off', () => {
    const result = read(LAFISE_DUAL)
    expect(result.bankId).toBe('lafise')
    expect(result.statements.map((s) => s.currency)).toEqual(['DOP', 'USD'])
    for (const s of result.statements) {
      expect(s.warnings).toEqual([])
      expect(s.confidence).toBe(0.95)
    }
  })

  it('reads the peso statement: card, cycle, balances, cut-off and movements', () => {
    const dop = read(LAFISE_DUAL).statements.find((s) => s.currency === 'DOP')!
    expect(dop).toMatchObject({
      sourceFormat: 'pdf',
      bankId: 'lafise',
      product: 'credit_card',
      last4: '4321',
      periodStart: '2026-10-11',
      periodEnd: '2026-11-10',
      openingBalance: '10000.00',
      closingBalance: '8734.50',
      cardStatement: {
        cutoffDate: '2026-11-10',
        dueDate: '2026-12-07',
        statementBalancePrimary: '8734.50',
        statementBalanceSecondary: '12.99',
        minimumPaymentPrimary: '1000.00',
        minimumPaymentSecondary: '5.00',
        creditLimit: null,
      },
    })
    expect(dop.lines).toEqual([
      { index: 0, date: '2026-10-02', amount: '734.50', direction: 'debit', description: 'SUPERMERCADO DEMO', reference: null },
      { index: 1, date: '2026-10-05', amount: '2500.00', direction: 'credit', description: 'ABONO A SU CUENTA ..; 2,500.00', reference: null },
      { index: 2, date: '2026-11-01', amount: '500.00', direction: 'debit', description: 'CARGO ANUAL DEMO', reference: null },
    ])
  })

  it('reads the dollar statement with its own currency as primary', () => {
    const usd = read(LAFISE_DUAL).statements.find((s) => s.currency === 'USD')!
    expect(usd.openingBalance).toBe('5.00')
    expect(usd.closingBalance).toBe('12.99')
    expect(usd.cardStatement).toMatchObject({
      statementBalancePrimary: '12.99',
      statementBalanceSecondary: '8734.50',
      minimumPaymentPrimary: '5.00',
      minimumPaymentSecondary: '1000.00',
    })
    expect(usd.lines.map((l) => [l.date, l.amount, l.direction])).toEqual([
      ['2026-10-12', '12.99', 'debit'],
      ['2026-10-15', '5.00', 'credit'],
    ])
  })

  it('leaves out an unused currency, and does not invent its balance', () => {
    const result = read(LAFISE_PESOS_ONLY)
    expect(result.statements.map((s) => s.currency)).toEqual(['DOP'])
    expect(result.statements[0].cardStatement?.statementBalanceSecondary).toBeNull()
    expect(result.statements[0].cardStatement?.minimumPaymentSecondary).toBeNull()
  })

  it('says when the movements read do not add up, instead of trusting them', () => {
    const missingLine = LAFISE_DUAL.filter((i) => i.y !== 337)
    const dop = read(missingLine).statements.find((s) => s.currency === 'DOP')!
    expect(dop.warnings).toContain('totals_mismatch')
    expect(dop.confidence).toBeLessThan(0.95)
  })
})

describe('QIK credit card statement', () => {
  it('reads card, period, limit, balances, due date and movements across pages', () => {
    const result = read(QIK_CARD)
    expect(result.bankId).toBe('qik')
    expect(result.statements).toHaveLength(1)
    const s = result.statements[0]
    expect(s).toMatchObject({
      bankId: 'qik',
      product: 'credit_card',
      last4: '4321',
      currency: 'DOP',
      periodStart: '2026-10-16',
      periodEnd: '2026-11-15',
      openingBalance: '500.00',
      closingBalance: '1520.00',
      cardStatement: {
        cutoffDate: '2026-11-15',
        dueDate: '2026-12-11',
        statementBalancePrimary: '1520.00',
        statementBalanceSecondary: null,
        minimumPaymentPrimary: '150.00',
        creditLimit: '20000.00',
      },
      confidence: 0.95,
      warnings: [],
    })
    expect(s.lines.map((l) => [l.index, l.date, l.amount, l.direction])).toEqual([
      [0, '2026-10-13', '1000.00', 'debit'],
      [1, '2026-10-21', '30.00', 'credit'],
      [2, '2026-10-31', '500.00', 'credit'],
      [3, '2026-11-04', '550.00', 'debit'],
    ])
  })

  it('joins a description that continues on the next row, but never the page footer', () => {
    const s = read(QIK_CARD).statements[0]
    expect(s.lines[1].description).toBe('Payment Return/prepaid Activation And Load/prepaid Load - Recompensas Qik Rebate Modom')
    expect(s.lines[3].description).toBe('Tienda Demo Santo Domingododom')
  })
})

describe('readPdfStatement', () => {
  it('says when no reader knows the bank', () => {
    const other: PdfTextItem[] = [{ page: 1, x: 10, y: 700, text: 'Estado de cuenta de Otro Banco' }]
    expect(readPdfStatement(other)).toEqual({ ok: false, reason: 'unknown_bank' })
  })

  it('says when the bank is known but its data cannot be read', () => {
    const noCutoffDate = LAFISE_DUAL.filter((i) => !(i.y === 640 && i.x === 443))
    expect(readPdfStatement(noCutoffDate)).toEqual({ ok: false, reason: 'unreadable' })
  })
})
