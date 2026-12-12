import { describe, expect, it } from 'vitest'
import {
  amountFromCents,
  checkTotals,
  cycleStart,
  parseAmount,
  parseDayMonthYear,
  parseSpanishDate,
  parseSpanishPeriod,
  signedAmount,
} from './values.ts'
import { groupRows } from './text-rows.ts'

describe('parseAmount', () => {
  it.each([
    ['3,782.31', '3782.31', false],
    ['RD$ 1,250.5', '1250.50', false],
    ['- RD$ 7.25', '7.25', true],
    ['US$6.99', '6.99', false],
    ['0.00', '0.00', false],
    ['1000', '1000.00', false],
  ])('%s', (raw, amount, negative) => {
    expect(parseAmount(raw)).toEqual({ amount, negative })
  })

  it.each(['', 'abc', '1,25.00', '1.234', '12/10/2026', '%'])('rejects %s', (raw) => {
    expect(parseAmount(raw)).toBeNull()
  })

  it('keeps the sign of a balance in the person\'s favour', () => {
    expect(signedAmount('- RD$ 50.00')).toBe('-50.00')
    expect(signedAmount('-0.00')).toBe('0.00')
  })
})

describe('dates', () => {
  it('reads day-first dates with two- or four-digit years', () => {
    expect(parseDayMonthYear('7/12/26')).toBe('2026-12-07')
    expect(parseDayMonthYear('10/11/2026')).toBe('2026-11-10')
    expect(parseDayMonthYear('11-12-2026')).toBe('2026-12-11')
    expect(parseDayMonthYear('31/02/2026')).toBeNull()
  })

  it('reads Spanish month names', () => {
    expect(parseSpanishDate('11 dic 2026')).toBe('2026-12-11')
    expect(parseSpanishDate('3 Sept. 2026')).toBe('2026-09-03')
  })

  it('reads a period whose start omits the year, across a new year too', () => {
    expect(parseSpanishPeriod('16 oct - 15 nov 2026')).toEqual({ start: '2026-10-16', end: '2026-11-15' })
    expect(parseSpanishPeriod('20 dic - 19 ene 2027')).toEqual({ start: '2026-12-20', end: '2027-01-19' })
  })

  it('starts a monthly cycle the day after the same date a month earlier', () => {
    expect(cycleStart('2026-11-10')).toBe('2026-10-11')
    expect(cycleStart('2026-01-05')).toBe('2025-12-06')
    expect(cycleStart('2026-03-31')).toBe('2026-03-01')
  })
})

describe('checkTotals', () => {
  it('adds charges and subtracts payments in cents', () => {
    const lines = [
      { amount: '0.10', direction: 'debit' as const },
      { amount: '0.20', direction: 'debit' as const },
      { amount: '5.00', direction: 'credit' as const },
    ]
    expect(checkTotals({ opening: '10.00', closing: '5.30', lines })).toBe(true)
    expect(checkTotals({ opening: '10.00', closing: '5.31', lines })).toBe(false)
    expect(checkTotals({ opening: '-0.30', closing: '0.00', lines: [lines[0], lines[1]] })).toBe(true)
  })
})

describe('amountFromCents', () => {
  it('formats positive, negative and zero cents without floating-point arithmetic', () => {
    expect(amountFromCents(BigInt(130025))).toBe('1300.25')
    expect(amountFromCents(BigInt(-505))).toBe('-5.05')
    expect(amountFromCents(BigInt(0))).toBe('0.00')
  })
})

describe('groupRows', () => {
  it('puts items on one row by baseline, left to right, pages in order', () => {
    const rows = groupRows([
      { page: 2, x: 10, y: 700, text: 'b' },
      { page: 1, x: 50, y: 501, text: 'right' },
      { page: 1, x: 10, y: 500, text: 'left' },
      { page: 1, x: 10, y: 600, text: 'top' },
      { page: 1, x: 10, y: 400, text: '  ' },
    ])
    expect(rows.map((r) => [r.page, r.cells.map((c) => c.text)])).toEqual([
      [1, ['top']],
      [1, ['left', 'right']],
      [2, ['b']],
    ])
  })
})
