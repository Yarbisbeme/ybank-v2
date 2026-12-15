import { describe, expect, it } from 'vitest'
import {
  addDays,
  endOfMonth,
  groupRules,
  monthLeft,
  nextDates,
  ruleDatesInput,
  ruleSummary,
  weekAhead,
  type ScheduleRule,
  type UpcomingRow,
} from './schedules'

const row = (over: Partial<UpcomingRow>): UpcomingRow => ({
  schedule_id: 's1',
  due_date: '2026-12-16',
  status: 'planned',
  occurrence_id: null,
  transaction_id: null,
  mode: 'ask',
  type: 'expense',
  account_id: 'a1',
  transfer_to_account_id: null,
  currency: 'DOP',
  amount: 150,
  category_id: null,
  description: 'Transporte',
  ...over,
})

const rule = (over: Partial<ScheduleRule>): ScheduleRule => ({
  id: 's1',
  type: 'expense',
  account_id: 'a1',
  transfer_to_account_id: null,
  amount: 150,
  category_id: null,
  description: '',
  tag_ids: [],
  mode: 'ask',
  frequency: 'daily',
  weekdays: [1, 2, 3, 4, 5],
  month_day: null,
  starts_on: '2026-12-01',
  ends_on: null,
  generate_from: '2026-12-15',
  paused_at: null,
  pause_reason: null,
  ended_at: null,
  created_at: '2026-12-01T10:00:00Z',
  ...over,
})

describe('dates', () => {
  it('adds days across months and finds the month end', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(endOfMonth('2027-02-10')).toBe('2027-02-28')
    expect(endOfMonth('2028-02-10')).toBe('2028-02-29')
  })
})

describe('ruleSummary', () => {
  it('says the rule in a few words', () => {
    expect(ruleSummary({ frequency: 'daily', weekdays: [5, 1, 2, 3, 4], month_day: null })).toEqual({ key: 'weekdays' })
    expect(ruleSummary({ frequency: 'daily', weekdays: [1, 2, 3, 4, 5, 6, 7], month_day: null })).toEqual({ key: 'everyDay' })
    expect(ruleSummary({ frequency: 'daily', weekdays: [6, 1], month_day: null })).toEqual({ key: 'days', days: [1, 6] })
    expect(ruleSummary({ frequency: 'weekly', weekdays: [2], month_day: null })).toEqual({ key: 'weekly', day: 2 })
    expect(ruleSummary({ frequency: 'semimonthly', weekdays: null, month_day: null })).toEqual({ key: 'semimonthly' })
    expect(ruleSummary({ frequency: 'monthly', weekdays: null, month_day: 31 })).toEqual({ key: 'monthly', day: 31 })
  })
})

describe('weekAhead', () => {
  const today = '2026-12-15'
  const none = { type: null, accountId: null, endDate: null }
  it('shows what has not happened from tomorrow to a week out', () => {
    const rows = [
      row({ due_date: today }),
      row({ due_date: '2026-12-16' }),
      row({ due_date: '2026-12-22' }),
      row({ due_date: '2026-12-23' }),
      row({ due_date: '2026-12-17', status: 'skipped' }),
    ]
    expect(weekAhead(rows, today, none).map((r) => r.due_date)).toEqual(['2026-12-16', '2026-12-22'])
  })
  it('follows the type and account filters', () => {
    const rows = [row({ type: 'income' }), row({ type: 'expense', account_id: 'a2' }), row({ type: 'transfer', transfer_to_account_id: 'a2' })]
    expect(weekAhead(rows, today, { ...none, type: 'expense' })).toHaveLength(1)
    expect(weekAhead(rows, today, { ...none, accountId: 'a2' })).toHaveLength(2)
  })
  it('shows nothing when the date filter looks back', () => {
    expect(weekAhead([row({})], today, { ...none, endDate: '2026-12-01' })).toEqual([])
  })
})

describe('monthLeft', () => {
  it('adds what is still to come this month, per currency, without transfers', () => {
    const rows = [
      row({ due_date: '2026-12-15', status: 'pending', amount: 100 }),
      row({ due_date: '2026-12-31', amount: 50.1 }),
      row({ due_date: '2027-01-01', amount: 999 }),
      row({ due_date: '2026-12-20', status: 'recorded', amount: 999 }),
      row({ due_date: '2026-12-20', type: 'income', amount: 3000 }),
      row({ due_date: '2026-12-20', type: 'transfer', amount: 999 }),
      row({ due_date: '2026-12-20', currency: 'USD', amount: 10 }),
    ]
    expect(monthLeft(rows, '2026-12-15')).toEqual([
      { currency: 'DOP', income: 3000, expense: 150.1 },
      { currency: 'USD', income: 0, expense: 10 },
    ])
  })
})

describe('nextDates and groups', () => {
  it('takes each rule’s next date that has not happened', () => {
    const rows = [
      row({ due_date: '2026-12-15', status: 'recorded' }),
      row({ due_date: '2026-12-17' }),
      row({ due_date: '2026-12-16', status: 'skipped' }),
      row({ schedule_id: 's2', due_date: '2026-12-31' }),
    ]
    expect(Object.fromEntries(nextDates(rows, '2026-12-15'))).toEqual({ s1: '2026-12-17', s2: '2026-12-31' })
  })
  it('groups active rules by what happens on the day', () => {
    const g = groupRules([
      rule({ id: 'b', mode: 'auto', created_at: '2026-12-02' }),
      rule({ id: 'a', mode: 'auto', created_at: '2026-12-01' }),
      rule({ id: 'c', mode: 'ask' }),
      rule({ id: 'd', ended_at: '2026-12-10' }),
    ])
    expect(g.ask.map((r) => r.id)).toEqual(['c'])
    expect(g.auto.map((r) => r.id)).toEqual(['a', 'b'])
  })
  it('counts a rule’s dates from where it really starts', () => {
    expect(ruleDatesInput(rule({})).starts_on).toBe('2026-12-15')
    expect(ruleDatesInput(rule({ starts_on: '2027-01-05' })).starts_on).toBe('2027-01-05')
  })
})
