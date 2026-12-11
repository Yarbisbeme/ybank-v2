import { describe, expect, it } from 'vitest'
import { buildCreateAccountDecisions, createByHandPrefill, newAccountOutcome } from './new-account-view'
import type { StatementNewAccountProposal } from './types'

// Phase D, component 2 (owner 2026-12-09, maqueta estados-fase-d/comp2): «Crear esta cuenta» from a
// statement. Postgres proposes the account (statement_preview.newAccount) and creates it
// (statement_apply with createAccount); this only decides what the screen offers and sends.

const proposal = (over: Partial<StatementNewAccountProposal> = {}): StatementNewAccountProposal => ({
  name: 'Banco BHD 7777',
  type: 'savings',
  bankId: 'bhd',
  bankName: 'Banco BHD',
  institutionId: 'i-bhd',
  currency: 'DOP',
  last4: '7777',
  openingBalance: '1000',
  openingComputed: false,
  historyFrom: '2026-11-01',
  creditLimit: null,
  cutoffDay: null,
  isDualCard: false,
  canCreate: true,
  ...over,
})

describe('newAccountOutcome', () => {
  it('a statement YBank can create from', () => {
    expect(newAccountOutcome({ newAccount: proposal(), archivedMatch: null })).toBe('create')
  })
  it('an archived account with these digits: reactivate it, never a duplicate', () => {
    expect(newAccountOutcome({ newAccount: proposal(), archivedMatch: { id: 'a', name: 'BHD Ahorro', type: 'savings', currency: 'DOP', last4: '7777' } })).toBe('archived')
  })
  it('a card in pesos and dollars is created by hand for now', () => {
    expect(newAccountOutcome({ newAccount: proposal({ isDualCard: true, canCreate: false }), archivedMatch: null })).toBe('dual')
  })
  it('a statement without its closing balance cannot create the account', () => {
    expect(newAccountOutcome({ newAccount: proposal({ canCreate: false }), archivedMatch: null })).toBe('noBalance')
  })
  it('no proposal at all (an older server): nothing is offered', () => {
    expect(newAccountOutcome({ newAccount: undefined, archivedMatch: null })).toBe('none')
  })
})

describe('buildCreateAccountDecisions', () => {
  it('every line becomes its history (acceptLines empty) and the name typed is kept, trimmed', () => {
    expect(buildCreateAccountDecisions({ name: '  Ahorro de la casa ', type: 'savings', creditLimit: '', currentBalance: '' }, proposal())).toEqual({
      acceptLines: [],
      createAccount: { name: 'Ahorro de la casa', type: 'savings' },
    })
  })
  it('an empty name keeps the proposal', () => {
    expect(buildCreateAccountDecisions({ name: ' ', type: 'checking', creditLimit: '', currentBalance: '' }, proposal()).createAccount).toEqual({
      name: 'Banco BHD 7777',
      type: 'checking',
    })
  })
  it('today in the bank becomes today’s adjustment; the limit only for a card', () => {
    expect(buildCreateAccountDecisions({ name: 'Visa', type: 'credit_card', creditLimit: '50,000', currentBalance: '1,500.50' }, proposal())).toEqual({
      acceptLines: [],
      createAccount: { name: 'Visa', type: 'credit_card', creditLimit: 50000 },
      currentBalance: 1500.5,
    })
    expect(buildCreateAccountDecisions({ name: 'X', type: 'savings', creditLimit: '50000', currentBalance: '' }, proposal()).createAccount).not.toHaveProperty('creditLimit')
  })
  it('a card limit from the statement goes when nothing was typed', () => {
    expect(buildCreateAccountDecisions({ name: 'Qik', type: 'credit_card', creditLimit: '', currentBalance: '' }, proposal({ type: 'credit_card', creditLimit: '30000' })).createAccount).toEqual({
      name: 'Qik',
      type: 'credit_card',
      creditLimit: 30000,
    })
  })
  it('the balance the bank shows today goes with the day it reported it', () => {
    expect(
      buildCreateAccountDecisions(
        { name: 'Qik', type: 'savings', creditLimit: '', currentBalance: '19,184.75' },
        proposal({ bankId: 'qik', currentBalance: '19184.75', currentBalanceDate: '2026-12-11' }),
      ),
    ).toEqual({
      acceptLines: [],
      createAccount: { name: 'Qik', type: 'savings' },
      currentBalance: 19184.75,
      currentBalanceDate: '2026-12-11',
    })
  })
})

describe('createByHandPrefill: «Crear a mano» opens the account form with bank and digits', () => {
  it('takes the bank, digits and currency of the statement', () => {
    expect(createByHandPrefill(proposal())).toEqual({ institutionId: 'i-bhd', last4: '7777', currency: 'DOP' })
  })
  it('without a known bank there is nothing to prefill', () => {
    expect(createByHandPrefill(proposal({ institutionId: null }))).toBeNull()
  })
})
