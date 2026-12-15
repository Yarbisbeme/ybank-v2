// Cache keys of the scheduled movements (docs/propuestas/movimientos-programados.md).
export const scheduleKeys = {
  all: ['schedules'] as const,
  list: () => ['schedules', 'list'] as const,
  upcoming: (from: string) => ['schedules', 'upcoming', from] as const,
  due: (today: string) => ['schedules', 'due', today] as const,
  occurrences: (id: string) => ['schedules', 'occurrences', id] as const,
  fromTransaction: (id: string) => ['schedules', 'from-transaction', id] as const,
  nextDates: (rule: string) => ['schedules', 'next-dates', rule] as const,
}
