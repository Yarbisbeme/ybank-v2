import { describe, expect, it } from 'vitest'
import { categoryName, isCategoryKey } from './categories'
import { CATALOGS } from './catalogs'

// System categories have a stable key (categories.key) and are worded by the catalog; the ones
// each person creates have no key and are shown exactly as written.

const words = (locale: 'es' | 'en') => (key: keyof (typeof CATALOGS)['es']['categories']) => CATALOGS[locale].categories[key]

describe('categoryName', () => {
  it('a system category in each language', () => {
    expect(categoryName({ key: 'groceries', name: 'Supermercado' }, words('en'))).toBe('Groceries')
    expect(categoryName({ key: 'groceries', name: 'Supermercado' }, words('es'))).toBe('Supermercado')
  })
  it("a person's own category (no key) is shown as written", () => {
    expect(categoryName({ key: null, name: 'Colmado de Juan' }, words('en'))).toBe('Colmado de Juan')
    expect(categoryName({ name: 'Mi categoría' }, words('en'))).toBe('Mi categoría')
  })
  it('a key the app does not know yet keeps the name from the database', () => {
    expect(categoryName({ key: 'brand_new', name: 'Nueva' }, words('en'))).toBe('Nueva')
  })
  it('no category: null (the screen says "no category" in its language)', () => {
    expect(categoryName(null, words('en'))).toBeNull()
  })
})

describe('isCategoryKey', () => {
  it('only the keys of the catalog', () => {
    expect(isCategoryKey('gifts_received')).toBe(true)
    expect(isCategoryKey('toString')).toBe(false)
    expect(isCategoryKey(null)).toBe(false)
  })
})
