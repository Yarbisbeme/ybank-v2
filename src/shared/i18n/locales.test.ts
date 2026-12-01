import { describe, expect, it } from 'vitest'
import { DEFAULT_LOCALE, LOCALES, isLocale, localeFromAcceptLanguage, resolveLocale } from './locales'

// Which language the app speaks (owner's decisions, 2026-11-30): the person's choice first, then
// the browser's language, Spanish by default. Pure: web and the future mobile apps share it.

describe('LOCALES', () => {
  it('Spanish (source) and English; Spanish by default', () => {
    expect(LOCALES).toEqual(['es', 'en'])
    expect(DEFAULT_LOCALE).toBe('es')
  })

  it('isLocale only accepts supported languages', () => {
    expect(isLocale('en')).toBe(true)
    expect(isLocale('fr')).toBe(false)
    expect(isLocale(undefined)).toBe(false)
  })
})

describe('localeFromAcceptLanguage', () => {
  it('takes the first supported language by preference (q), ignoring the region', () => {
    expect(localeFromAcceptLanguage('en-US,en;q=0.9,es;q=0.8')).toBe('en')
    expect(localeFromAcceptLanguage('fr-FR,fr;q=0.9,es-DO;q=0.8,en;q=0.7')).toBe('es')
    expect(localeFromAcceptLanguage('es;q=0.5,en;q=0.9')).toBe('en')
  })

  it('nothing supported or no header: null (the caller decides the default)', () => {
    expect(localeFromAcceptLanguage('fr,de')).toBeNull()
    expect(localeFromAcceptLanguage(null)).toBeNull()
    expect(localeFromAcceptLanguage('')).toBeNull()
  })
})

describe('resolveLocale', () => {
  it('the saved choice wins over the browser', () => {
    expect(resolveLocale({ saved: 'es', acceptLanguage: 'en-US' })).toBe('es')
  })

  it('no choice yet: the browser language, if supported', () => {
    expect(resolveLocale({ saved: null, acceptLanguage: 'en-GB,en;q=0.8' })).toBe('en')
  })

  it('an unknown saved value is ignored; then Spanish', () => {
    expect(resolveLocale({ saved: 'xx', acceptLanguage: 'fr' })).toBe('es')
    expect(resolveLocale({})).toBe('es')
  })
})
