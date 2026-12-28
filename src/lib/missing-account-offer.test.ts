import { describe, expect, it } from 'vitest'
import { missingAccountOffer } from './missing-account-offer'

// Buzón (owner 2026-12-08): a bank email naming an account YBank does not have active offers to
// reactivate the archived one or to create it, then records the email. Never on its own.

const row = (reason_code: string, reason_params: Record<string, unknown>) => ({
  id: 'e1',
  reason_code,
  reason_params,
  event: { amount: 500, currency: 'DOP', accountLast4: '1234', bankId: 'popular' },
})

const archived = { archivedAccountId: 'a-old', archivedAccountName: 'Nómina vieja' }
const bank = { bankId: 'popular', bankName: 'Banco Popular', institutionId: 'inst-1', last4: '1234', currency: 'DOP' }

describe('missingAccountOffer', () => {
  it('offers to reactivate the archived account with those digits', () => {
    expect(missingAccountOffer(row('account_not_found_by_digits', { ...bank, ...archived }), [])).toEqual({
      kind: 'reactivate',
      accountId: 'a-old',
      accountName: 'Nómina vieja',
    })
  })

  it('offers to create it, filled with the bank, the digits and the currency, when none is archived', () => {
    expect(missingAccountOffer(row('account_not_found_by_digits', bank), [])).toEqual({
      kind: 'create',
      institutionId: 'inst-1',
      bankName: 'Banco Popular',
      last4: '1234',
      currency: 'DOP',
    })
  })

  it('an email with no digits offers to create one without them', () => {
    const { last4: _omit, ...noDigits } = bank
    void _omit
    const r = { ...row('account_missing_in_email', noDigits), event: { amount: 500, currency: 'USD' } }
    expect(missingAccountOffer(r, [])).toEqual({
      kind: 'create',
      institutionId: 'inst-1',
      bankName: 'Banco Popular',
      last4: null,
      currency: 'DOP',
    })
  })

  it('takes digits and currency from the email itself when the params lack them', () => {
    const r = row('account_not_found_by_digits', { bankName: 'Banco Popular', institutionId: 'inst-1' })
    expect(missingAccountOffer(r, [])).toMatchObject({ kind: 'create', last4: '1234', currency: 'DOP' })
  })

  it('if the archived account was reactivated since, it offers just to record the email there', () => {
    const accounts = [{ id: 'a-old', name: 'Nómina', is_active: true }]
    expect(missingAccountOffer(row('account_not_found_by_digits', { ...bank, ...archived }), accounts)).toEqual({
      kind: 'retry',
      accountId: 'a-old',
      accountName: 'Nómina',
    })
  })

  it('nothing to offer without the bank (no institution to create the account at)', () => {
    expect(missingAccountOffer(row('account_not_found_by_digits', { last4: '1234' }), [])).toBeNull()
  })

  it('nothing to offer for any other reason', () => {
    expect(missingAccountOffer(row('amount_missing', { ...bank, ...archived }), [])).toBeNull()
  })

  it('once its card is linked to an account, an email from that card offers to record it there', () => {
    const accounts = [
      { id: 'a-1', name: 'Ahorro Popular', is_active: true, currency: 'DOP', last_4_digits: '9001' },
      { id: 'a-2', name: 'Corriente', is_active: true, currency: 'DOP', last_4_digits: '9002' },
    ]
    const aliases = [{ account_id: 'a-1', last4: '1234', is_current: true }]
    expect(missingAccountOffer(row('account_not_found_by_digits', bank), accounts, aliases)).toEqual({
      kind: 'retry',
      accountId: 'a-1',
      accountName: 'Ahorro Popular',
    })
  })

  it('digits in another currency, or on two accounts, still offer to create it', () => {
    const accounts = [
      { id: 'a-1', name: 'Dólares', is_active: true, currency: 'USD', last_4_digits: null },
      { id: 'a-2', name: 'Ahorro', is_active: true, currency: 'DOP', last_4_digits: '1234' },
      { id: 'a-3', name: 'Corriente', is_active: true, currency: 'DOP', last_4_digits: null },
    ]
    expect(
      missingAccountOffer(row('account_not_found_by_digits', bank), accounts.slice(0, 1), [
        { account_id: 'a-1', last4: '1234', is_current: true },
      ]),
    ).toMatchObject({ kind: 'create' })
    expect(
      missingAccountOffer(row('account_not_found_by_digits', bank), accounts, [
        { account_id: 'a-3', last4: '1234', is_current: true },
      ]),
    ).toMatchObject({ kind: 'create' })
  })
})
