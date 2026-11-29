import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { detectCurrency, normalizeAmount, parseMoney } from './money'

describe('parseMoney', () => {
  it.each([
    ['RD$1,234.56', '1234.56', 'DOP'],
    ['RD$ 1.234,56', '1234.56', 'DOP'],
    ['DOP 1,234.56', '1234.56', 'DOP'],
    ['US$12.50', '12.50', 'USD'],
    ['USD 12,50', '12.50', 'USD'],
    ['RD$ 25,000', '25000.00', 'DOP'],
    ['RD$1.234.567,8', '1234567.80', 'DOP'],
    ['Monto: RD$ 500.00', '500.00', 'DOP'],
    ['US$ 0.99', '0.99', 'USD'],
  ])('%s -> %s %s', (text, amount, currency) => {
    expect(parseMoney(text)).toEqual({ amount, currency })
  })

  it('uses the template currency when the text has no marker', () => {
    expect(parseMoney('$ 1,234.00', 'DOP')).toEqual({ amount: '1234.00', currency: 'DOP' })
    expect(parseMoney('$ 1,234.00')).toBeNull()
  })

  it('rejects ambiguous or malformed amounts instead of guessing', () => {
    for (const bad of ['RD$ 1,23,4', 'RD$ 12.345,6.7', 'RD$ ,50', 'RD$ 1..2', 'RD$', 'RD$ 1,2345'])
      expect(parseMoney(bad), bad).toBeNull()
  })
})

describe('detectCurrency', () => {
  it('reads the markers banks use', () => {
    expect(detectCurrency('Consumo por US$ 20')).toBe('USD')
    expect(detectCurrency('USD 20')).toBe('USD')
    expect(detectCurrency('RD$ 20')).toBe('DOP')
    expect(detectCurrency('20 pesos')).toBe('DOP')
    expect(detectCurrency('20')).toBeNull()
  })
})

// Property tests (doc 06 §5): any amount, written in either convention, reads back exactly.
// Integer cents stay exact well below Number.MAX_SAFE_INTEGER.
const cents = fc.integer({ min: 1, max: 99_999_999_999 })
const toDecimal = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`
const group = (int: string, sep: string) => int.replace(/\B(?=(\d{3})+(?!\d))/g, sep)

describe('normalizeAmount (properties)', () => {
  it('US style "1,234.56" round-trips', () => {
    fc.assert(
      fc.property(cents, (c) => {
        const [int, dec] = toDecimal(c).split('.')
        expect(normalizeAmount(`${group(int, ',')}.${dec}`)).toBe(toDecimal(c))
      }),
    )
  })

  it('European style "1.234,56" round-trips', () => {
    fc.assert(
      fc.property(cents, (c) => {
        const [int, dec] = toDecimal(c).split('.')
        expect(normalizeAmount(`${group(int, '.')},${dec}`)).toBe(toDecimal(c))
      }),
    )
  })

  it('whole amounts with thousands separators read as integers', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1000, max: 999_999_999 }), fc.constantFrom(',', '.'), (n, sep) => {
        expect(normalizeAmount(group(String(n), sep))).toBe(`${n}.00`)
      }),
    )
  })

  it('never produces a float artefact: always digits, a dot and two decimals', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const r = normalizeAmount(s)
        if (r !== null) expect(r).toMatch(/^\d+\.\d{2}$/)
      }),
    )
  })
})
