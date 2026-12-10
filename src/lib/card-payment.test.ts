import { describe, expect, it } from 'vitest'
import {
  daysBetween,
  defaultPaySide,
  dueStatus,
  dueTone,
  favorAmounts,
  usageIsApprox,
  nextPaymentView,
  initialPayChoice,
  payChoiceForAmount,
  payOptions,
  sideStatementUnknown,
  type CardCycleRow,
} from './card-payment'
import type { CardSummaryRow } from './credit-card'

// T4b (doc 09 §5): "Próximo pago" answers "when and how much do I pay?". The figures come
// from credit_card_cycle / credit_card_summary (Postgres); this only decides what to show.

const cycle = (over: Partial<CardCycleRow> = {}): CardCycleRow => ({
  primary_id: 'dop',
  secondary_id: 'usd',
  last_cutoff: '2026-12-05',
  next_cutoff: '2027-01-05',
  due_date: '2026-12-25',
  days_to_due: 6,
  statement_balance_primary: 12000,
  statement_balance_secondary: 140,
  paid_primary: 0,
  paid_secondary: 0,
  pending_primary: 12000,
  pending_secondary: 140,
  minimum_payment_primary: 600,
  minimum_payment_secondary: 15,
  minimum_pending_primary: 600,
  minimum_pending_secondary: 15,
  statement_source: 'computed',
  ...over,
})

const summary = (over: Partial<CardSummaryRow> = {}): CardSummaryRow => ({
  primary_id: 'dop',
  secondary_id: 'usd',
  currency: 'DOP',
  credit_limit: 100000,
  debt_primary: 15000,
  debt_secondary: 180,
  favor_primary: 0,
  favor_secondary: 0,
  available: 74200,
  used_percent: 26,
  ...over,
})

const currencies = { primary: 'DOP', secondary: 'USD' }

describe('nextPaymentView', () => {
  it('leads with the due date and shows, per currency, the statement, what is left and the minimum', () => {
    expect(nextPaymentView(cycle(), currencies)).toEqual({
      kind: 'due',
      dueDate: '2026-12-25',
      daysToDue: 6,
      urgent: false,
      sides: [
        { side: 'primary', currency: 'DOP', statement: 12000, pending: 12000, minimum: { kind: 'amount', amount: 600 } },
        { side: 'secondary', currency: 'USD', statement: 140, pending: 140, minimum: { kind: 'amount', amount: 15 } },
      ],
    })
  })

  it('5 days or fewer is urgent; a passed due date with something left too', () => {
    expect(nextPaymentView(cycle({ days_to_due: 5 }), currencies)).toMatchObject({ urgent: true })
    expect(nextPaymentView(cycle({ days_to_due: -2 }), currencies)).toMatchObject({ urgent: true })
    expect(nextPaymentView(cycle({ days_to_due: 6 }), currencies)).toMatchObject({ urgent: false })
  })

  it('a minimum nobody recorded is unknown (null), never 0', () => {
    const view = nextPaymentView(
      cycle({ minimum_payment_primary: null, minimum_pending_primary: null }),
      currencies,
    )
    expect(view).toMatchObject({ kind: 'due' })
    if (view.kind === 'due') expect(view.sides[0].minimum).toEqual({ kind: 'note' })
  })

  it('a recorded minimum that was already paid is "covered", never DOP 0.00', () => {
    const view = nextPaymentView(
      cycle({ pending_primary: 7450, minimum_payment_primary: 1250, minimum_pending_primary: 0 }),
      currencies,
    )
    expect(view.kind === 'due' && view.sides[0].minimum).toEqual({ kind: 'covered' })
  })

  it('a minimum recorded as 0 shows 0: the bank asked for nothing', () => {
    const view = nextPaymentView(cycle({ minimum_payment_primary: 0, minimum_pending_primary: 0 }), currencies)
    expect(view.kind === 'due' && view.sides[0].minimum).toEqual({ kind: 'amount', amount: 0 })
  })

  it('nothing left of the statement in any currency: up to date', () => {
    expect(nextPaymentView(cycle({ pending_primary: 0, pending_secondary: 0 }), currencies)).toEqual({
      kind: 'settled',
      dueDate: '2026-12-25',
      lastCutoff: '2026-12-05',
      nextCutoff: '2027-01-05',
    })
  })

  it('without a cutoff or due day there is no cycle: ask to set the days', () => {
    expect(nextPaymentView(null, currencies)).toEqual({ kind: 'setup' })
    expect(nextPaymentView(cycle({ last_cutoff: null }), currencies)).toEqual({ kind: 'setup' })
    expect(nextPaymentView(cycle({ due_date: null, days_to_due: null }), currencies)).toEqual({ kind: 'setup' })
  })

  it('a card in pesos only has no dollar column', () => {
    const view = nextPaymentView(cycle({ secondary_id: null }), { primary: 'DOP', secondary: null })
    expect(view.kind === 'due' && view.sides.map((s) => s.currency)).toEqual(['DOP'])
  })
})

// statement_source = 'unknown' (doc 09 K1, #276): the card was added after its last cutoff and the
// bank's balance was never recorded, so what it owed that day is unknown: the balance at the cutoff
// and what is left come NULL (maybe on one side only). Dates still come. Owner, 2026-12-09.
const unknownCycle = (over: Partial<CardCycleRow> = {}) =>
  cycle({
    statement_source: 'unknown',
    statement_balance_primary: null,
    statement_balance_secondary: null,
    pending_primary: null,
    pending_secondary: null,
    minimum_payment_primary: null,
    minimum_payment_secondary: null,
    minimum_pending_primary: null,
    minimum_pending_secondary: null,
    ...over,
  })

describe('the cutoff nobody recorded (statement_source = unknown)', () => {
  it('is never "up to date": it says what is missing, with the due date that is known', () => {
    expect(nextPaymentView(unknownCycle(), currencies)).toEqual({
      kind: 'unknown',
      dueDate: '2026-12-25',
      daysToDue: 6,
      urgent: false,
      lastCutoff: '2026-12-05',
    })
    expect(nextPaymentView(unknownCycle({ days_to_due: 2 }), currencies)).toMatchObject({ kind: 'unknown', urgent: true })
  })

  it('a card in pesos only, unknown: the same', () => {
    expect(nextPaymentView(unknownCycle({ secondary_id: null }), { primary: 'DOP', secondary: null })).toMatchObject({
      kind: 'unknown',
    })
  })

  it('one side unknown: that side has no figure (null, never 0) and the card is not up to date', () => {
    const view = nextPaymentView(
      unknownCycle({ statement_balance_primary: 12000, pending_primary: 0 }),
      currencies,
    )
    expect(view.kind).toBe('due')
    if (view.kind === 'due') {
      expect(view.sides.map((s) => [s.currency, s.statement, s.pending])).toEqual([
        ['DOP', 12000, 0],
        ['USD', null, null],
      ])
    }
  })

  // #278 (owner saw it on staging, 2026-12-09): what is left never exceeds what the card owes today,
  // so a side with no debt comes with pending 0 even when its cutoff is unknown. It is paid off:
  // never «Falta el corte» on a card that owes nothing.
  it('an unknown side that owes nothing (pending 0) is up to date, not «falta el corte»', () => {
    expect(nextPaymentView(unknownCycle({ pending_primary: 0, pending_secondary: 0 }), currencies)).toMatchObject({
      kind: 'settled',
    })
    const half = nextPaymentView(
      unknownCycle({ statement_balance_primary: 12000, pending_primary: 12000, pending_secondary: 0 }),
      currencies,
    )
    expect(half.kind === 'due' && half.sides.map((s) => [s.currency, s.pending])).toEqual([
      ['DOP', 12000],
      ['USD', 0],
    ])
    expect(sideStatementUnknown(unknownCycle({ pending_secondary: 0 }), 'secondary')).toBe(false)
  })

  it('tells which side is unknown', () => {
    const c = unknownCycle({ statement_balance_primary: 12000, pending_primary: 12000 })
    expect(sideStatementUnknown(c, 'primary')).toBe(false)
    expect(sideStatementUnknown(c, 'secondary')).toBe(true)
    expect(sideStatementUnknown(cycle(), 'primary')).toBe(false)
    expect(sideStatementUnknown(unknownCycle({ secondary_id: null }), 'secondary')).toBe(false)
  })

  it('Pagar: «Al corte» cannot be chosen and nothing is chosen for you (owner: option A, not «Todo»)', () => {
    const options = payOptions('primary', unknownCycle(), summary())
    expect(options).toEqual([
      { option: 'minimum', amount: null },
      { option: 'statement', amount: null, unknown: true },
      { option: 'total', amount: 15000 },
    ])
    expect(initialPayChoice(options)).toBe('custom')
  })

  it('Pagar opens on the side with something known left, pesos first', () => {
    expect(defaultPaySide(unknownCycle({ statement_balance_secondary: 140, pending_secondary: 140 }))).toBe('secondary')
    expect(defaultPaySide(unknownCycle())).toBe('primary')
  })
})

describe('dueStatus (worded by each client: accounts.due.*)', () => {
  it('speaks in days, like people do', () => {
    expect(dueStatus(6)).toEqual({ key: 'inDays', days: 6 })
    expect(dueStatus(1)).toEqual({ key: 'tomorrow', days: 1 })
    expect(dueStatus(0)).toEqual({ key: 'today', days: 0 })
    expect(dueStatus(-1)).toEqual({ key: 'yesterday', days: 1 })
    expect(dueStatus(-3)).toEqual({ key: 'overdue', days: 3 })
  })
})

describe('dueTone: the colour of the due line', () => {
  it('secondary ink with time, pending within 5 days, debit once it passed', () => {
    expect(dueTone(6)).toBe('muted')
    expect(dueTone(5)).toBe('pending')
    expect(dueTone(0)).toBe('pending')
    expect(dueTone(-1)).toBe('debit')
  })
})

describe('daysBetween (calendar days, for "el próximo corte es el 15 dic, en 7 días")', () => {
  it('counts whole days across months and years', () => {
    expect(daysBetween('2026-12-08', '2026-12-15')).toBe(7)
    expect(daysBetween('2026-12-28', '2027-01-05')).toBe(8)
    expect(daysBetween('2026-12-08', '2026-12-08')).toBe(0)
  })
})

describe('limit use and money in favour', () => {
  it('the use is approximate only when dollars are owed (converted with the app rate)', () => {
    expect(usageIsApprox(summary())).toBe(true)
    expect(usageIsApprox(summary({ debt_secondary: 0 }))).toBe(false)
    expect(usageIsApprox(summary({ secondary_id: null, debt_secondary: 0 }))).toBe(false)
    expect(usageIsApprox(null)).toBe(false)
  })

  it('lists what is in favour per currency, pesos first, and nothing when there is none', () => {
    expect(favorAmounts(summary({ favor_primary: 0, favor_secondary: 25 }), currencies)).toEqual([
      { currency: 'USD', amount: 25 },
    ])
    expect(favorAmounts(summary({ favor_primary: 300, favor_secondary: 25 }), currencies)).toEqual([
      { currency: 'DOP', amount: 300 },
      { currency: 'USD', amount: 25 },
    ])
    expect(favorAmounts(summary(), currencies)).toEqual([])
    expect(favorAmounts(null, currencies)).toEqual([])
  })
})

describe('Pagar: options and defaults', () => {
  it('pays the side with something left, pesos first', () => {
    expect(defaultPaySide(cycle())).toBe('primary')
    expect(defaultPaySide(cycle({ pending_primary: 0 }))).toBe('secondary')
    expect(defaultPaySide(cycle({ pending_primary: 0, pending_secondary: 0 }))).toBe('primary')
    expect(defaultPaySide(cycle({ pending_primary: 0, secondary_id: null }))).toBe('primary')
  })

  it('Mínimo · Al corte · Todo with the amount of each for the chosen side', () => {
    expect(payOptions('primary', cycle(), summary())).toEqual([
      { option: 'minimum', amount: 600 },
      { option: 'statement', amount: 12000 },
      { option: 'total', amount: 15000 },
    ])
    expect(payOptions('secondary', cycle(), summary()).map((o) => o.amount)).toEqual([15, 140, 180])
  })

  it('an option without an amount (no minimum recorded, already paid) cannot be chosen', () => {
    const options = payOptions(
      'primary',
      cycle({ minimum_pending_primary: null, pending_primary: 0 }),
      summary(),
    )
    expect(options.map((o) => o.amount)).toEqual([null, null, 15000])
  })

  it('without the summary "Todo" is unknown', () => {
    expect(payOptions('primary', cycle(), null)[2].amount).toBeNull()
  })
})

describe('Pagar from «Traspaso»: the same options and choices as the sheet', () => {
  it('opens on «Al corte» with its amount', () => {
    const options = payOptions('primary', cycle(), summary())
    expect(initialPayChoice(options)).toBe('statement')
  })

  it('without «Al corte» it opens on the first option that has an amount, else on a typed amount', () => {
    expect(initialPayChoice(payOptions('primary', cycle({ pending_primary: 0 }), summary()))).toBe('minimum')
    expect(initialPayChoice(payOptions('primary', null, null))).toBe('custom')
  })

  it('a card without a known cycle offers only «Todo», from the summary', () => {
    expect(payOptions('primary', null, summary()).map((o) => o.amount)).toEqual([null, null, 15000])
    expect(initialPayChoice(payOptions('primary', null, summary()))).toBe('total')
  })

  it('a typed amount marks the option it equals, or none', () => {
    const options = payOptions('primary', cycle(), summary())
    expect(payChoiceForAmount(options, '600')).toBe('minimum')
    expect(payChoiceForAmount(options, '15000.00')).toBe('total')
    expect(payChoiceForAmount(options, '700')).toBe('custom')
    expect(payChoiceForAmount(options, '')).toBe('custom')
  })
})
