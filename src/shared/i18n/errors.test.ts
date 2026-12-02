import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { authErrorRef, dbErrorRef, errorRef, zodErrorRef } from './errors'

// Errors travel as a catalog key (errors.<section>.<name>) and its params, so the web and the
// mobile apps word them in their language; the original text is kept for codes the app does not
// know yet (phase 4 of i18n).

describe('dbErrorRef', () => {
  it('a database error with a known code: its key and params', () => {
    const error = { message: 'No encontramos una cuenta DOP terminada en 1234', details: JSON.stringify({ code: 'ybank.account_not_found_by_digits', params: { currency: 'DOP', last4: '1234' } }) }
    expect(dbErrorRef(error)).toEqual({ key: 'db.account_not_found_by_digits', params: { currency: 'DOP', last4: '1234' }, text: error.message })
  })
  it('a code the app does not know yet, or no code at all: no key, the text as it came', () => {
    expect(dbErrorRef({ message: 'Algo nuevo', details: JSON.stringify({ code: 'ybank.brand_new_rule', params: {} }) })).toEqual({ key: null, params: {}, text: 'Algo nuevo' })
    expect(dbErrorRef({ message: 'duplicate key value' })).toEqual({ key: null, params: {}, text: 'duplicate key value' })
  })
  it('params that are not plain values are dropped', () => {
    const error = { message: 'x', details: JSON.stringify({ code: 'ybank.account_digits_taken', params: { last4: '1234', deep: { a: 1 } } }) }
    expect(dbErrorRef(error).params).toEqual({ last4: '1234' })
  })
})

describe('zodErrorRef', () => {
  const schema = z.object({ amount: z.number().positive('amountPositive'), id: z.string().uuid() })
  it('the schema message is the key of the validation section', () => {
    const r = schema.safeParse({ amount: -1, id: '00000000-0000-0000-0000-000000000000' })
    expect(!r.success && zodErrorRef(r.error)).toMatchObject({ key: 'validation.amountPositive' })
  })
  it("zod's own messages (no key of ours) become the generic invalid value", () => {
    const r = schema.safeParse({ amount: 1, id: 'nope' })
    expect(!r.success && zodErrorRef(r.error)).toMatchObject({ key: 'validation.invalid' })
  })
})

describe('authErrorRef', () => {
  it("Supabase Auth's codes have their words; others keep the provider's message", () => {
    expect(authErrorRef({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toMatchObject({ key: 'auth.invalid_credentials' })
    expect(authErrorRef({ code: 'something_else', message: 'Provider said so' })).toEqual({ key: null, params: {}, text: 'Provider said so' })
  })
})

describe('errorRef', () => {
  it('a key of ours with its params', () => {
    expect(errorRef('action.cardNotFound')).toEqual({ key: 'action.cardNotFound', params: {}, text: '' })
    expect(errorRef('auth.password_failed', { message: 'weak' }).params).toEqual({ message: 'weak' })
  })
})
