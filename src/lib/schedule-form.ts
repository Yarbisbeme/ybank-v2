/**
 * The «Se repite» part of the + form (docs/propuestas/movimientos-programados.md §2). Pure: what
 * comes chosen, what blocks the save, which notes to show and the rule sent to save_schedule().
 * The dates themselves always come from the database (schedule_next_dates), never from here.
 */

export type RepeatFrequency = 'none' | 'daily' | 'weekly' | 'semimonthly' | 'monthly'
export type DueMode = 'ask' | 'auto'
/** ISO weekday: 1 = Monday … 7 = Sunday, as the database stores it. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

export const REPEAT_FREQUENCIES: RepeatFrequency[] = ['none', 'daily', 'weekly', 'semimonthly', 'monthly']
export const ISO_WEEKDAYS: IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7]

/** Test id of each option: «Quincena» is semimonthly in the database and -biweekly in the tests. */
export const REPEAT_TEST_IDS: Record<RepeatFrequency, string> = {
  none: 'form-repeat-none',
  daily: 'form-repeat-daily',
  weekly: 'form-repeat-weekly',
  semimonthly: 'form-repeat-biweekly',
  monthly: 'form-repeat-monthly',
}

/** A YYYY-MM-DD read as a calendar day, with no time zone involved. */
function dayParts(isoDate: string): { y: number; m: number; d: number } {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number)
  return { y, m, d }
}

export function isoWeekdayOf(isoDate: string): IsoWeekday {
  const { y, m, d } = dayParts(isoDate)
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  return (js === 0 ? 7 : js) as IsoWeekday
}

/** Daily starts Monday to Friday (the bus to work); weekly, on the first date's weekday. */
export function defaultWeekdays(frequency: RepeatFrequency, startsOn: string): IsoWeekday[] {
  if (frequency === 'daily') return [1, 2, 3, 4, 5]
  if (frequency === 'weekly') return [isoWeekdayOf(startsOn)]
  return []
}

/** Monthly starts on the first date's day of the month. */
export function defaultMonthDay(startsOn: string): number {
  return dayParts(startsOn).d
}

/** Cash has no bank email behind it, so it records on its own; a bank account asks (no double movement). */
export function defaultDueMode(accountType: string | null | undefined): DueMode {
  return accountType === 'cash' ? 'auto' : 'ask'
}

/** Daily takes several days; weekly, one (tapping another day moves it). */
export function toggleWeekday(frequency: RepeatFrequency, days: IsoWeekday[], day: IsoWeekday): IsoWeekday[] {
  if (frequency === 'weekly') return [day]
  return days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b)
}

export interface RepeatState {
  frequency: RepeatFrequency
  weekdays: IsoWeekday[]
  monthDay: number
  startsOn: string
  endsOn: string | null
}

/** Why «Guardar y repetir» is off, or null. */
export function repeatProblem(r: RepeatState): 'weekdays' | 'monthDay' | 'endsBeforeStart' | null {
  if ((r.frequency === 'daily' || r.frequency === 'weekly') && r.weekdays.length === 0) return 'weekdays'
  if (r.frequency === 'monthly' && !(Number.isInteger(r.monthDay) && r.monthDay >= 1 && r.monthDay <= 31)) {
    return 'monthDay'
  }
  if (r.endsOn && r.endsOn.slice(0, 10) < r.startsOn.slice(0, 10)) return 'endsBeforeStart'
  return null
}

export type RepeatNote = 'shorterMonth' | 'semimonthly' | 'pastStart'

/** The lines under the dates: what the rule does on short months, quincena, and a past start. */
export function repeatNotes(r: RepeatState, today: string): RepeatNote[] {
  const notes: RepeatNote[] = []
  if (r.frequency === 'monthly' && r.monthDay > 28) notes.push('shorterMonth')
  if (r.frequency === 'semimonthly') notes.push('semimonthly')
  if (r.frequency !== 'none' && r.startsOn.slice(0, 10) < today.slice(0, 10)) notes.push('pastStart')
  return notes
}

/** The repeat part of the rule, as schedule_next_dates() and save_schedule() read it. */
export function repeatRule(r: RepeatState): Record<string, unknown> | null {
  if (r.frequency === 'none') return null
  return {
    frequency: r.frequency,
    weekdays: r.frequency === 'daily' || r.frequency === 'weekly' ? r.weekdays : null,
    month_day: r.frequency === 'monthly' ? r.monthDay : null,
    starts_on: r.startsOn.slice(0, 10),
    ends_on: r.endsOn ? r.endsOn.slice(0, 10) : null,
  }
}
