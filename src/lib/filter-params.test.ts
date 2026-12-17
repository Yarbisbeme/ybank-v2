import { describe, expect, it } from 'vitest'
import { filtersFromParams } from './filter-params'

const params = (query: string) => new URLSearchParams(query)

describe('filtersFromParams', () => {
  it('reads every filter a link can carry', () => {
    expect(
      filtersFromParams(params('tagId=t1&type=expense&accountId=a1&categoryId=c1&search=gasolina')),
    ).toEqual({ tagId: 't1', type: 'expense', accountId: 'a1', categoryId: 'c1', search: 'gasolina' })
  })

  it('returns only the keys in the address, so the filters the person set by hand stay (audit A7)', () => {
    // After the tag chip is removed the address keeps only the account: search, type and dates
    // must not be touched.
    expect(filtersFromParams(params('accountId=a1'))).toEqual({ accountId: 'a1' })
    expect(filtersFromParams(params(''))).toEqual({})
  })

  it('ignores a type it does not know', () => {
    expect(filtersFromParams(params('type=refund'))).toEqual({})
  })

  it('takes the search as the address decodes it, so a "%" does not break the page', () => {
    expect(filtersFromParams(params('search=50%25%20off'))).toEqual({ search: '50% off' })
  })

  it('ignores empty values', () => {
    expect(filtersFromParams(params('tagId=&search='))).toEqual({})
  })
})

describe('filtersFromParams when the address changes', () => {
  it('clears a key the address lost and leaves the rest alone (removing the tag chip)', () => {
    expect(filtersFromParams(params('accountId=a1'), params('tagId=t1&accountId=a1'))).toEqual({
      accountId: 'a1',
      tagId: null,
    })
  })

  it('clears what the address carried when it goes back to plain Movimientos', () => {
    expect(filtersFromParams(params(''), params('accountId=a1'))).toEqual({ accountId: null })
  })

  it('never clears a key the address never had, like a search typed on the screen', () => {
    expect(filtersFromParams(params(''), params('tagId=t1'))).not.toHaveProperty('search')
  })
})
