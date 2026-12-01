import { describe, expect, it } from 'vitest'
import { dbErrorText, readDbError } from './errors'

describe('readDbError', () => {
  it('reads a coded database error: code and parameters from details, text from message', () => {
    const error = {
      message: 'Otra cuenta en esa moneda ya termina en 1111',
      details: '{"code": "ybank.account_digits_taken", "params": {"last4": "1111"}}',
    }
    expect(readDbError(error)).toEqual({
      key: 'ybank.account_digits_taken',
      params: { last4: '1111' },
      text: 'Otra cuenta en esa moneda ya termina en 1111',
    })
    expect(dbErrorText(error)).toBe('Otra cuenta en esa moneda ya termina en 1111')
  })

  it('keeps other errors as they are', () => {
    expect(readDbError({ message: 'Failed to fetch', details: null })).toEqual({ key: null, params: {}, text: 'Failed to fetch' })
    expect(readDbError({ message: 'duplicate key', details: 'Key (id)=(1) already exists.' })).toEqual({ key: null, params: {}, text: 'duplicate key' })
    expect(dbErrorText(null)).toBe('Error desconocido')
  })

  it('ignores details that look like a code but are not one of ours', () => {
    expect(readDbError({ message: 'x', details: '{"code": "other.thing", "params": {}}' }).key).toBeNull()
    expect(readDbError({ message: 'x', details: '{"code": "ybank.card_not_found", "params": [1]}' })).toEqual({
      key: 'ybank.card_not_found',
      params: {},
      text: 'x',
    })
  })
})
