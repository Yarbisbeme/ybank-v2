import { describe, expect, it } from 'vitest'
import { dbErrorText, readDbError } from './errors'

describe('readDbError', () => {
  it('reads a keyed database error: key, parameters and Spanish fallback', () => {
    const error = {
      message: 'ybank.account_digits_taken',
      details: '{"last4": "1111"}',
      hint: 'Otra cuenta en esa moneda ya termina en 1111',
    }
    expect(readDbError(error)).toEqual({
      key: 'ybank.account_digits_taken',
      params: { last4: '1111' },
      text: 'Otra cuenta en esa moneda ya termina en 1111',
    })
    expect(dbErrorText(error)).toBe('Otra cuenta en esa moneda ya termina en 1111')
  })

  it('keeps other errors as they are', () => {
    expect(readDbError({ message: 'Failed to fetch', details: null, hint: null })).toEqual({ key: null, params: {}, text: 'Failed to fetch' })
    expect(dbErrorText(null)).toBe('Error desconocido')
  })

  it('a key without hint or with bad details still shows something', () => {
    expect(readDbError({ message: 'ybank.card_not_found', details: 'not json', hint: null })).toEqual({
      key: 'ybank.card_not_found',
      params: {},
      text: 'ybank.card_not_found',
    })
  })
})
