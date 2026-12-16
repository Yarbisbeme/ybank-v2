// Pure helpers for the scheduled movements screens (docs/propuestas/movimientos-programados.md §2):
// «Esta semana viene» in Movimientos, the Programados page and a rule's sheet. The dates come from
// the database (upcoming_scheduled, schedule_next_dates); these only pick, group and add them up.
import type { IsoWeekday } from './schedule-form'

export type ScheduleFrequency = 'daily' | 'weekly' | 'semimonthly' | 'monthly'

/** A rule as the screens read it (scheduled_transactions, through RLS). */
export interface ScheduleRule {
  id: string
  type: 'income' | 'expense' | 'transfer' | 'payment'
  account_id: string
  transfer_to_account_id: string | null
  amount: number
  category_id: string | null
  description: string
  tag_ids: string[]
  mode: 'ask' | 'auto'
  frequency: ScheduleFrequency
  weekdays: number[] | null
  month_day: number | null
  starts_on: string
  ends_on: string | null
  generate_from: string
  paused_at: string | null
  pause_reason: 'by_user' | 'account_archived' | null
  ended_at: string | null
  created_at: string
  /** The parts of a split expense; empty when the rule has none (its amount is their sum). */
  items: ScheduleItem[]
}

/** One part of a split rule or of one of its days (scheduled_transactions.items). */
export interface ScheduleItem {
  name: string
  category_id: string | null
  amount: number
}

/** One date of one rule (upcoming_scheduled). */
export interface UpcomingRow {
  schedule_id: string
  due_date: string
  /** planned: nothing happened yet. pending: waits for the person. */
  status: 'planned' | 'pending' | 'recorded' | 'skipped'
  occurrence_id: string | null
  transaction_id: string | null
  mode: 'ask' | 'auto'
  type: ScheduleRule['type']
  account_id: string
  transfer_to_account_id: string | null
  currency: string
  amount: number
  category_id: string | null
  description: string | null
  /** Why a pending date was not recorded on its own (an app error code, or missed_day). */
  reason_code?: string | null
  reason_params?: unknown
  /** The parts this date records with: the day's own when it was confirmed with others. */
  items?: ScheduleItem[]
}

/** How far ahead the screens read: covers the next date of any rule (a month is 31 days at most). */
export const UPCOMING_DAYS = 62
/** «Esta semana viene»: tomorrow and the six days after it. */
export const WEEK_AHEAD_DAYS = 7
export const WEEK_AHEAD_ROWS = 3

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function endOfMonth(iso: string): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

export type RuleSummary =
  | { key: 'everyDay' }
  | { key: 'weekdays' }
  | { key: 'days'; days: IsoWeekday[] }
  | { key: 'weekly'; day: IsoWeekday }
  | { key: 'semimonthly' }
  | { key: 'monthly'; day: number }

/** The rule in a few words: «De lunes a viernes», «Cada martes», «Cada mes el 31». */
export function ruleSummary(rule: Pick<ScheduleRule, 'frequency' | 'weekdays' | 'month_day'>): RuleSummary {
  const days = [...(rule.weekdays ?? [])].sort((a, b) => a - b) as IsoWeekday[]
  switch (rule.frequency) {
    case 'daily':
      if (days.length === 0 || days.length === 7) return { key: 'everyDay' }
      if (days.join() === '1,2,3,4,5') return { key: 'weekdays' }
      return { key: 'days', days }
    case 'weekly':
      return { key: 'weekly', day: days[0] ?? 1 }
    case 'semimonthly':
      return { key: 'semimonthly' }
    case 'monthly':
      return { key: 'monthly', day: rule.month_day ?? 1 }
  }
}

export const isActive = (rule: Pick<ScheduleRule, 'ended_at'>) => rule.ended_at === null
const isAhead = (row: UpcomingRow) => row.status === 'planned' || row.status === 'pending'

export interface UpcomingFilter {
  type: 'income' | 'expense' | 'transfer' | null
  accountId: string | null
  endDate: string | null
}

/**
 * «Esta semana viene»: what has not happened yet from tomorrow to a week out, following the
 * list's filters. A date filter that ends before today is a look back: nothing comes.
 */
export function weekAhead(rows: UpcomingRow[], today: string, filter: UpcomingFilter): UpcomingRow[] {
  if (filter.endDate && filter.endDate < today) return []
  const last = addDays(today, WEEK_AHEAD_DAYS)
  return rows.filter(
    (row) =>
      row.status === 'planned' &&
      row.due_date > today &&
      row.due_date <= last &&
      (!filter.type || row.type === filter.type || (filter.type === 'transfer' && row.type === 'payment')) &&
      (!filter.accountId || row.account_id === filter.accountId || row.transfer_to_account_id === filter.accountId),
  )
}

/** How far back «Por confirmar» looks: a date the engine left pending while the server was off. */
export const DUE_LOOKBACK_DAYS = 60

const matchesFilter = (row: UpcomingRow, filter: Partial<UpcomingFilter>) =>
  (!filter.type || row.type === filter.type || (filter.type === 'transfer' && row.type === 'payment')) &&
  (!filter.accountId || row.account_id === filter.accountId || row.transfer_to_account_id === filter.accountId)

/**
 * «Por confirmar» at the top of Hoy: the dates that wait for the person (today's and any older one
 * the engine left pending), oldest first. Hidden when the date filter leaves today out.
 */
export function dueNow(
  rows: UpcomingRow[],
  today: string,
  filter: Partial<UpcomingFilter> & { startDate?: string | null },
): UpcomingRow[] {
  if (filter.endDate && filter.endDate < today) return []
  if (filter.startDate && filter.startDate > today) return []
  return rows
    .filter((row) => row.status === 'pending' && row.occurrence_id !== null && row.due_date <= today && matchesFilter(row, filter))
    .sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0))
}

/** The pending dates for Por revisar and Inicio's count: every one, with no screen filter. */
export const pendingOccurrences = (rows: UpcomingRow[], today: string) => dueNow(rows, today, {})

export interface MonthLeft {
  currency: string
  income: number
  expense: number
}

/**
 * «Hasta el 31, si todo se cumple»: what is still to come this month, one line per currency and
 * never converted. Transfers stay out, because they move money between the person's own accounts.
 */
export function monthLeft(rows: UpcomingRow[], today: string): MonthLeft[] {
  const last = endOfMonth(today)
  const byCurrency = new Map<string, MonthLeft>()
  for (const row of rows) {
    if (!isAhead(row) || row.due_date < today || row.due_date > last) continue
    if (row.type !== 'income' && row.type !== 'expense') continue
    const line = byCurrency.get(row.currency) ?? { currency: row.currency, income: 0, expense: 0 }
    line[row.type] = Math.round((line[row.type] + Number(row.amount)) * 100) / 100
    byCurrency.set(row.currency, line)
  }
  return [...byCurrency.values()].sort((a, b) => (a.currency === 'DOP' ? -1 : b.currency === 'DOP' ? 1 : a.currency.localeCompare(b.currency)))
}

/** Each rule's next date that has not happened, from today. */
export function nextDates(rows: UpcomingRow[], today: string): Map<string, string> {
  const next = new Map<string, string>()
  for (const row of rows) {
    if (!isAhead(row) || row.due_date < today) continue
    const seen = next.get(row.schedule_id)
    if (!seen || row.due_date < seen) next.set(row.schedule_id, row.due_date)
  }
  return next
}

/** The Programados page: rules that ask on the day, then rules written down alone; the newest last. */
export function groupRules(rules: ScheduleRule[]): { ask: ScheduleRule[]; auto: ScheduleRule[] } {
  const active = rules.filter(isActive).sort((a, b) => a.created_at.localeCompare(b.created_at))
  return { ask: active.filter((r) => r.mode === 'ask'), auto: active.filter((r) => r.mode === 'auto') }
}

/**
 * The repeat part of a rule, as schedule_next_dates reads it, counted from where it really starts.
 * null when the rule has no dates left (its end date is before the next one it would make): there
 * is nothing to ask for, and the database would refuse an end before the start.
 */
export function ruleDatesInput(rule: ScheduleRule): Record<string, unknown> | null {
  const from = rule.generate_from > rule.starts_on ? rule.generate_from : rule.starts_on
  if (rule.ends_on && rule.ends_on < from) return null
  return {
    frequency: rule.frequency,
    weekdays: rule.weekdays,
    month_day: rule.month_day,
    starts_on: from,
    ends_on: rule.ends_on,
  }
}

/**
 * The parts as the database stores them (jsonb), read safely: anything that is not a part with a
 * positive amount is left out, so a screen never shows a broken part.
 */
export function parseScheduleItems(raw: unknown): ScheduleItem[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((part) => {
    if (!part || typeof part !== 'object') return []
    const p = part as Record<string, unknown>
    const amount = Number(p.amount)
    if (!Number.isFinite(amount) || amount <= 0) return []
    return [{
      name: typeof p.name === 'string' ? p.name : '',
      category_id: typeof p.category_id === 'string' ? p.category_id : null,
      amount: Math.round(amount * 100) / 100,
    }]
  })
}

/** What the parts add up to, in cents so 0.1 + 0.2 is 0.3: the total of a split, everywhere. */
export function sumParts(amounts: (number | string | null | undefined)[]): number {
  const cents = amounts.reduce<number>((sum, value) => {
    const n = typeof value === 'string' ? Number(value.replace(/,/g, '').trim() || 0) : Number(value ?? 0)
    return sum + (Number.isFinite(n) ? Math.round(n * 100) : 0)
  }, 0)
  return cents / 100
}

/**
 * The parts a split date is confirmed with: null when they are the planned ones (the date records
 * as planned), else every part with its new amount. 'invalid' while any amount is not a positive
 * number, so nothing half-typed is sent.
 */
export function changedParts(planned: ScheduleItem[], typed: string[]): ScheduleItem[] | null | 'invalid' {
  const amounts = typed.map((text) => Number(text.replace(/,/g, '').trim()))
  if (amounts.length !== planned.length || amounts.some((n) => !Number.isFinite(n) || n <= 0)) return 'invalid'
  const rounded = amounts.map((n) => Math.round(n * 100) / 100)
  if (rounded.every((n, i) => n === planned[i].amount)) return null
  return planned.map((part, i) => ({ ...part, amount: rounded[i] }))
}
