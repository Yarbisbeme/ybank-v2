import { describe, expect, it } from 'vitest'
import {
  defaultDueMode,
  defaultMonthDay,
  defaultWeekdays,
  isoWeekdayOf,
  repeatNotes,
  repeatProblem,
  repeatRule,
  toggleWeekday,
  type RepeatState,
} from './schedule-form'

const base: RepeatState = { frequency: 'daily', weekdays: [1, 2, 3, 4, 5], monthDay: 15, startsOn: '2026-12-15', endsOn: null }

describe('schedule form', () => {
  it('reads the ISO weekday of a calendar day', () => {
    expect(isoWeekdayOf('2026-12-14')).toBe(1) // Monday
    expect(isoWeekdayOf('2026-12-20')).toBe(7) // Sunday
  })

  it('daily comes Monday to Friday; weekly, on the first date', () => {
    expect(defaultWeekdays('daily', '2026-12-17')).toEqual([1, 2, 3, 4, 5])
    expect(defaultWeekdays('weekly', '2026-12-17')).toEqual([4])
    expect(defaultWeekdays('monthly', '2026-12-17')).toEqual([])
  })

  it('monthly comes on the first date day', () => {
    expect(defaultMonthDay('2026-12-31')).toBe(31)
  })

  it('cash records on its own; a bank account asks', () => {
    expect(defaultDueMode('cash')).toBe('auto')
    expect(defaultDueMode('savings')).toBe('ask')
    expect(defaultDueMode(null)).toBe('ask')
  })

  it('daily takes several days and weekly one', () => {
    expect(toggleWeekday('daily', [1, 3], 2)).toEqual([1, 2, 3])
    expect(toggleWeekday('daily', [1, 3], 3)).toEqual([1])
    expect(toggleWeekday('weekly', [1], 5)).toEqual([5])
  })

  it('daily with no day marked cannot be saved', () => {
    expect(repeatProblem({ ...base, weekdays: [] })).toBe('weekdays')
    expect(repeatProblem(base)).toBeNull()
  })

  it('an end before the start cannot be saved', () => {
    expect(repeatProblem({ ...base, endsOn: '2026-12-01' })).toBe('endsBeforeStart')
  })

  it('monthly on the 31st explains short months; quincena explains its two days', () => {
    expect(repeatNotes({ ...base, frequency: 'monthly', monthDay: 31 }, '2026-12-15')).toEqual(['shorterMonth'])
    expect(repeatNotes({ ...base, frequency: 'monthly', monthDay: 28 }, '2026-12-15')).toEqual([])
    expect(repeatNotes({ ...base, frequency: 'semimonthly' }, '2026-12-15')).toEqual(['semimonthly'])
  })

  it('a first date in the past says it starts from the next date', () => {
    expect(repeatNotes({ ...base, startsOn: '2026-12-05' }, '2026-12-15')).toEqual(['pastStart'])
    expect(repeatNotes({ ...base, frequency: 'none', startsOn: '2026-12-05' }, '2026-12-15')).toEqual([])
  })

  it('sends only what the frequency uses', () => {
    expect(repeatRule({ ...base, frequency: 'none' })).toBeNull()
    expect(repeatRule({ ...base, frequency: 'monthly', monthDay: 31 })).toEqual({
      frequency: 'monthly',
      weekdays: null,
      month_day: 31,
      starts_on: '2026-12-15',
      ends_on: null,
    })
    expect(repeatRule(base)).toMatchObject({ frequency: 'daily', weekdays: [1, 2, 3, 4, 5], month_day: null })
  })
})
