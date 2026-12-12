import { describe, expect, it } from 'vitest'
import {
  APAP_SAVINGS,
  BHD_SAVINGS,
  BHD_SAVINGS_EMPTY,
  LAFISE_DUAL,
  LAFISE_PESOS_ONLY,
  POPULAR_ACCOUNT,
  POPULAR_NEW_YEAR,
  POPULAR_WRONG_COLUMN,
  QIK_CARD,
  QIK_SAVINGS,
  SCOTIABANK_ACCOUNT,
  SCOTIABANK_NEW_YEAR,
} from './__fixtures__/statements.ts'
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

describe('QIK savings statement', () => {
  it('reads the monthly period, account and newest-first movements across pages', () => {
    const result = read(QIK_SAVINGS)
    expect(result.bankId).toBe('qik')
    const [s] = result.statements
    expect(s).toMatchObject({
      bankId: 'qik', product: 'account', last4: '7890', currency: 'DOP',
      periodStart: '2026-11-01', periodEnd: '2026-11-30',
      openingBalance: '800.00', closingBalance: '1300.25', confidence: 0.95, warnings: [],
    })
    expect(s.lines.map((l) => `${l.date} ${l.direction} ${l.amount} ${l.description}`)).toEqual([
      '2026-11-30 credit 0.25 Interés pagado',
      '2026-11-30 debit 200.00 Pago Tarjeta de Crédito Qik',
      '2026-11-26 credit 500.00 Crédito a cuenta',
      '2026-11-02 credit 300.00 Depósito Demo',
      '2026-11-02 debit 100.00 Retiro Demo',
    ])
  })

  it('takes closing from the newest running balance, never the generation-date balance', () => {
    const generatedLater = QIK_SAVINGS.map((i) => i.text === 'RD$ 1,400.00' ? { ...i, text: 'RD$ 9,999.99' } : i)
    const [s] = read(generatedLater).statements
    expect(s.openingBalance).toBe('800.00')
    expect(s.closingBalance).toBe('1300.25')
    expect(s.warnings).toEqual([])
  })

  it('keeps the balance the bank shows today apart from the period closing balance', () => {
    const [s] = read(QIK_SAVINGS).statements
    expect(s.currentBalance).toBe('1400.00')
    expect(s.currentBalanceDate).toBe('2026-12-05')
    expect(s.closingBalance).toBe('1300.25')
  })

  it('reads a negative generation-date balance with its sign', () => {
    const overdrawn = QIK_SAVINGS.map((i) => i.text === 'RD$ 1,400.00' ? { ...i, text: 'RD$ -250.00' } : i)
    const [s] = read(overdrawn).statements
    expect(s.currentBalance).toBe('-250.00')
  })

  it('leaves the current balance empty when the PDF does not print one', () => {
    const withoutBalance = QIK_SAVINGS.filter((i) => !/^Balance al\b/.test(i.text))
    const [s] = read(withoutBalance).statements
    expect(s.currentBalance).toBeNull()
    expect(s.currentBalanceDate).toBeNull()
  })

  it('rejects a statement without movements instead of using its generation-date balance as closing', () => {
    const withoutMovements = QIK_SAVINGS.filter((i) => !/^\d{2}\/\d{2}\/\d{4}$/.test(i.text))
    expect(readPdfStatement(withoutMovements)).toEqual({ ok: false, reason: 'unreadable' })
  })

  it('flags a summary that does not equal the movement totals', () => {
    const wrongSummary = QIK_SAVINGS.map((i) => i.text === 'RD$ 800.00' ? { ...i, text: 'RD$ 801.00' } : i)
    const [s] = read(wrongSummary).statements
    expect(s.warnings).toEqual(['summary_mismatch'])
    expect(s.confidence).toBe(0.6)
  })

  it('checks every running balance, including movements between the endpoints', () => {
    const wrongRunningBalance = QIK_SAVINGS.map((i) => i.text === 'RD$ 1,000.00' ? { ...i, text: 'RD$ 999.00' } : i)
    const [s] = read(wrongRunningBalance).statements
    expect(s.warnings).toEqual(['totals_mismatch'])
    expect(s.confidence).toBe(0.6)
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

describe('Scotiabank account statement', () => {
  it('reads period, balances and every movement with its sign; detail lines only when readable', () => {
    const result = readPdfStatement(SCOTIABANK_ACCOUNT)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [s] = result.statements
    expect(s).toMatchObject({
      bankId: 'scotiabank', product: 'account', last4: '3344', currency: 'DOP',
      periodStart: '2026-10-31', periodEnd: '2026-11-30', openingBalance: '1000.00', closingBalance: '2630.00', warnings: [],
    })
    expect(s.lines.map((l) => `${l.date} ${l.direction} ${l.amount} ${l.description}`)).toEqual([
      '2026-11-02 debit 3000.00 Deb Transf / Pago',
      '2026-11-13 credit 5000.00 CREDITO NOMINA · EMPRESA DEMO SRL',
      '2026-11-16 debit 70.00 CARGO POR SERVICIO',
      '2026-11-30 credit 1200.00 CREDITO SCOTIADIRECT',
      '2026-11-30 debit 1500.00 Deb Retiro',
    ])
    expect(s.confidence).toBeGreaterThan(0.9)
  })

  it('a statement across the new year starting below zero', () => {
    const result = readPdfStatement(SCOTIABANK_NEW_YEAR)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [s] = result.statements
    expect(s.openingBalance).toBe('-25.59')
    expect(s.lines.map((l) => l.date)).toEqual(['2025-11-30', '2025-12-15'])
    expect(s.warnings).toEqual([])
  })

  it('a line read with the wrong sign is flagged against the printed totals', () => {
    const flipped = SCOTIABANK_ACCOUNT.map((i) => (i.text === 'RD$ 70.00 -' ? { ...i, text: 'RD$ 70.00 +' } : i))
    const result = readPdfStatement(flipped)
    expect(result.ok && result.statements[0].warnings).toEqual(expect.arrayContaining(['totals_mismatch', 'summary_mismatch']))
  })
})

describe('APAP savings statement', () => {
  it('reads the header and the movements by their Débito / Crédito column', () => {
    const result = readPdfStatement(APAP_SAVINGS)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [s] = result.statements
    expect(s).toMatchObject({ bankId: 'apap', product: 'account', last4: '9876', currency: 'DOP', closingBalance: '2350.25', openingBalance: null, periodEnd: '2026-11-30' })
    expect(s.lines.map((l) => `${l.date} ${l.direction} ${l.amount} ${l.description} ${l.reference}`)).toEqual([
      '2026-11-02 credit 1500.00 Credito Acuerdo REFDEMO0001',
      '2026-11-10 debit 400.00 Retiro Cajero REFDEMO0002',
      '2026-10-30 credit 0.25 INTERES CREDITO 9876-20261031',
    ])
    expect(s.periodStart).toBe('2026-10-30')
    expect(s.warnings).toContain('no_opening_balance')
  })
})

describe('BHD savings statement', () => {
  it('reads the right column and the movements, checked against the printed totals', () => {
    const result = readPdfStatement(BHD_SAVINGS)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [s] = result.statements
    expect(s).toMatchObject({
      bankId: 'bhd', product: 'account', last4: '0025', currency: 'DOP',
      periodStart: '2026-11-01', periodEnd: '2026-11-30', openingBalance: '1000.00', closingBalance: '1300.00', warnings: [],
    })
    expect(s.lines.map((l) => `${l.date} ${l.direction} ${l.amount} ${l.description} ${l.reference}`)).toEqual([
      '2026-11-05 credit 500.00 DEPOSITO DEMO R0001',
      '2026-11-20 debit 200.00 PAGO DEMO R0002',
    ])
  })

  it('a month with nothing moved (the only real layout seen so far)', () => {
    const result = readPdfStatement(BHD_SAVINGS_EMPTY)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.statements[0]).toMatchObject({ openingBalance: '1000.00', closingBalance: '1000.00', lines: [], warnings: [] })
  })
})

describe('Banco Popular account statement', () => {
  it('reads the account, period, balances and each movement by its Débito / Crédito column', () => {
    const result = read(POPULAR_ACCOUNT)
    expect(result.bankId).toBe('popular')
    const [s] = result.statements
    expect(s).toMatchObject({
      bankId: 'popular', product: 'account', last4: '6789', currency: 'DOP',
      periodStart: '2026-11-08', periodEnd: '2026-12-07', openingBalance: '-150.00', closingBalance: '1100.35',
      warnings: [], confidence: 0.95,
    })
    expect(s.lines.map((l) => `${l.date} ${l.direction} ${l.amount} ${l.description}`)).toEqual([
      '2026-11-10 credit 5000.00 DEPOSITO DEMO',
      '2026-11-12 debit 3000.00 COMPRA DEMO',
      '2026-11-20 credit 1250.00 Transf. via MB desde DEMO',
      '2026-11-25 debit 1999.75 AUT PAGO DEMO',
      '2026-11-30 credit 0.10 INTERESES GANADOS',
    ])
  })

  it('a statement across the new year dates December movements in the previous year', () => {
    const [s] = read(POPULAR_NEW_YEAR).statements
    expect([s.periodStart, s.periodEnd, s.lines[0].date]).toEqual(['2026-12-08', '2027-01-07', '2026-12-10'])
    expect(s.warnings).toEqual([])
  })

  it('a debit read in the credit column is flagged against the balances and the printed totals', () => {
    const [s] = read(POPULAR_WRONG_COLUMN).statements
    expect(s.warnings).toEqual(expect.arrayContaining(['totals_mismatch', 'summary_mismatch']))
    expect(s.confidence).toBe(0.6)
  })
})

describe('QIK savings account statement', () => {
  it('reads period, account, balances and newest-first movements across pages', () => {
    const result = read(QIK_SAVINGS)
    expect(result.bankId).toBe('qik')
    expect(result.statements).toHaveLength(1)
    const s = result.statements[0]
    expect(s).toMatchObject({
      bankId: 'qik',
      product: 'account',
      last4: '7890',
      currency: 'DOP',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      openingBalance: '800.00',
      closingBalance: '1300.25',
      currentBalance: '1400.00',
      currentBalanceDate: '2026-12-05',
      confidence: 0.95,
      warnings: [],
    })
    expect(s.lines.map((l) => `${l.date} ${l.direction} ${l.amount} ${l.description}`)).toEqual([
      '2026-11-30 credit 0.25 Interés pagado',
      '2026-11-30 debit 200.00 Pago Tarjeta de Crédito Qik',
      '2026-11-26 credit 500.00 Crédito a cuenta',
      '2026-11-02 credit 300.00 Depósito Demo',
      '2026-11-02 debit 100.00 Retiro Demo',
    ])
  })

  it('recognizes range period "Período: Octubre 2026 - Noviembre 2026"', () => {
    const rangeStatement = QIK_SAVINGS.map((i) => i.text === 'Período: Noviembre 2026' ? { ...i, text: 'Período: Octubre 2026 - Noviembre 2026' } : i)
    const result = readPdfStatement(rangeStatement)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.statements[0].periodStart).toBe('2026-10-01')
    expect(result.statements[0].periodEnd).toBe('2026-11-30')
  })
})
