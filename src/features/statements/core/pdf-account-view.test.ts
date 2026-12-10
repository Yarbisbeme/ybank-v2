import { describe, expect, it } from 'vitest'
import {
  offerRememberDigits,
  paperCardOf,
  pdfAccountOutcome,
  statementForFocus,
} from './pdf-account-view'
import type { NormalizedStatement } from './types'

// Phase D, component 1 (owner 2026-12-09, maqueta estados-fase-d/comp1): the PDF decides the
// account. YBank reads the bank and digits, Postgres finds the account (statement_resolve_account);
// this only decides what the screen does with the answer.

const st = (over: Partial<NormalizedStatement> = {}): NormalizedStatement => ({
  sourceFormat: 'pdf',
  bankId: 'bhd',
  product: 'account',
  last4: '4108',
  currency: 'DOP',
  periodStart: '2026-11-09',
  periodEnd: '2026-12-08',
  closingBalance: '62124.25',
  lines: [],
  ...over,
})

describe('statementForFocus', () => {
  it('compares the statement in the currency of the account in focus', () => {
    const dop = st(), usd = st({ currency: 'USD' })
    expect(statementForFocus([dop, usd], 'USD').currency).toBe('USD')
    expect(statementForFocus([dop, usd], 'DOP').currency).toBe('DOP')
  })
  it('without one in that currency, the first (pesos come first)', () => {
    expect(statementForFocus([st({ currency: 'USD' })], 'DOP').currency).toBe('USD')
  })
  it('never sends the account in focus: the PDF decides (accountId null)', () => {
    expect(statementForFocus([st({ accountId: 'x' })], 'DOP').accountId).toBeNull()
  })
})

describe('pdfAccountOutcome', () => {
  const account = (id: string) => ({ id, name: 'BHD Ahorro', type: 'savings', currency: 'DOP', last_4_digits: '4108' })
  it('the same account in focus: nothing to say', () => {
    expect(pdfAccountOutcome({ accountStatus: 'matched', account: account('a') }, 'a')).toEqual({ kind: 'same' })
  })
  it('another of my accounts: switch to it and say so', () => {
    expect(pdfAccountOutcome({ accountStatus: 'matched', account: account('b') }, 'a')).toEqual({
      kind: 'switched',
      accountId: 'b',
    })
  })
  it('no account of mine: it is not in YBank', () => {
    expect(pdfAccountOutcome({ accountStatus: 'not_found', account: null }, 'a')).toEqual({ kind: 'not_found' })
  })
})

describe('paperCardOf: the card as the paper says it (bank, type, digits; no name, no balance)', () => {
  const banks = [
    { id: 'i-bhd', name: 'Banco BHD', bank_code: 'bhd', brand_color_primary: '#007a33', brand_color_secondary: '#005c26', logo_url: '/logos/banks/bhd.webp', card_pattern: 'dots' },
    { id: 'i-qik', name: 'Qik Banco Digital', bank_code: 'qik', brand_color_primary: '#00ffcc', brand_color_secondary: '#00d1b2', logo_url: '/logos/banks/qik.webp', card_pattern: 'geometric' },
  ]
  it('takes the bank colours and logo', () => {
    expect(paperCardOf(st(), banks)).toEqual({
      bankName: 'Banco BHD',
      color: '#007a33',
      secondaryColor: '#005c26',
      logoUrl: '/logos/banks/bhd.webp',
      pattern: 'dots',
      last4: '4108',
      currency: 'DOP',
      accountType: 'savings',
    })
  })
  it('a card statement is a credit card', () => {
    expect(paperCardOf(st({ bankId: 'qik', product: 'credit_card' }), banks)?.accountType).toBe('credit_card')
  })
  it('a bank YBank does not know: no invented card', () => {
    expect(paperCardOf(st({ bankId: 'otro' }), banks)).toBeNull()
  })
})

describe('offerRememberDigits: «Recordar que 9012 también es BHD Ahorro»', () => {
  it('when I chose the account by hand and the paper carries other digits', () => {
    expect(offerRememberDigits('9012', { last_4_digits: '0001' })).toBe(true)
  })
  it('not when they are already the account digits, or the paper has none', () => {
    expect(offerRememberDigits('0001', { last_4_digits: '0001' })).toBe(false)
    expect(offerRememberDigits(null, { last_4_digits: '0001' })).toBe(false)
    expect(offerRememberDigits('12', { last_4_digits: null })).toBe(false)
  })
})
