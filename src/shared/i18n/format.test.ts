import { describe, expect, it } from 'vitest'
import { monthName, shortDate } from './format'

// Month names and short dates in the app's language, from Intl (no hard-coded lists).
describe('monthName', () => {
  it('names the month (0-11) in each language', () => {
    expect(monthName(10, 'es')).toBe('noviembre')
    expect(monthName(10, 'en')).toBe('November')
  })
})

describe('shortDate', () => {
  it('a YYYY-MM-DD local date as day and short month, without shifting the day', () => {
    expect(shortDate('2026-11-28', 'es')).toBe('28 nov')
    expect(shortDate('2026-11-28', 'en')).toBe('Nov 28')
    expect(shortDate('2026-12-01', 'es')).toBe('1 dic')
  })

  it('with the year when asked (another year in a list)', () => {
    expect(shortDate('2025-12-31', 'es', { withYear: true })).toBe('31 dic de 2025')
    expect(shortDate('2025-12-31', 'en', { withYear: true })).toBe('Dec 31, 2025')
  })

  it('anything that is not a date comes back as is', () => {
    expect(shortDate('mañana', 'es')).toBe('mañana')
  })
})
