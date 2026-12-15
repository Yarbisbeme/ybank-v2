/** TanStack Query keys of the scheduled movements. */
export const scheduleKeys = {
  all: ['schedules'] as const,
  nextDates: (rule: string) => ['schedules', 'next-dates', rule] as const,
}
