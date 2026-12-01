import { describe, expect, it } from 'vitest'
import {
  PENDING_REVIEW_STATUSES,
  canAnnotateNotice,
  detectSwipeAxis,
  partitionReviewRows,
  prefillFromEvent,
  reasonText,
  resolveSwipeAction,
  reviewItemKind,
  reviewItemView,
} from './review-queue'

// Review queue for bank emails (doc 06 §3.3): what each pending email says and how it
// pre-fills the movement form. The DB decides what is pending and records it on confirm.

describe('PENDING_REVIEW_STATUSES', () => {
  it('what still needs the person', () => {
    expect(PENDING_REVIEW_STATUSES).toEqual(['needs_review', 'unknown_template', 'failed'])
  })
})

describe('reasonText', () => {
  it('reasons from the DB are already Spanish sentences', () => {
    expect(reasonText('No encontramos una cuenta DOP terminada en 1234', 'needs_review'))
      .toBe('No encontramos una cuenta DOP terminada en 1234')
  })

  it('codes are translated, never shown raw', () => {
    expect(reasonText('declined', 'needs_review')).toBe('El banco rechazó esta operación.')
    expect(reasonText('schedule_notice', 'needs_review')).toBe('Es un aviso de un pago programado, no un movimiento.')
    expect(reasonText('paired_with_existing_movement', 'recorded')).toBe('Emparejado con un movimiento que ya existía.')
  })

  it('without a reason, the status explains it', () => {
    expect(reasonText(null, 'unknown_template')).toBe('Aún no reconocemos este formato de correo.')
    expect(reasonText(null, 'failed')).toBe('No pudimos leer este correo.')
    expect(reasonText(null, 'needs_review')).toBe('Revísalo antes de registrarlo.')
  })
})

describe('reviewItemView', () => {
  const row = (event: Record<string, unknown> | null) => ({
    id: 'e1',
    status: 'needs_review',
    reason: null,
    subject: 'Notificación de consumo',
    received_at: '2026-11-30T14:00:00Z',
    event,
  })

  it('leads with the amount; the merchant or the counterparty names it', () => {
    expect(reviewItemView(row({ amount: '1234.50', currency: 'DOP', occurredOn: '2026-11-29', merchant: 'SUPERMERCADO X' })))
      .toMatchObject({ amount: 1234.5, currency: 'DOP', title: 'SUPERMERCADO X', date: '2026-11-29' })
    expect(reviewItemView(row({ amount: '50.00', currency: 'USD', occurredOn: '2026-11-29', counterpartyName: 'Ana' })).title)
      .toBe('Ana')
  })

  it('an email nobody could read shows its subject and no amount', () => {
    expect(reviewItemView(row(null))).toMatchObject({
      amount: null,
      title: 'Notificación de consumo',
      date: '2026-11-30',
    })
  })
})

describe('prefillFromEvent', () => {
  const accounts = [
    { id: 'pop', currency: 'DOP', last_4_digits: '1234', is_active: true },
    { id: 'pop-usd', currency: 'USD', last_4_digits: '1234', is_active: true },
    { id: 'qik', currency: 'DOP', last_4_digits: '2172', is_active: true },
    { id: 'old', currency: 'DOP', last_4_digits: '9999', is_active: false },
  ]
  const aliases = [{ account_id: 'qik', last4: '5555' }]

  it('a purchase: expense on the account with those digits and that currency', () => {
    expect(
      prefillFromEvent(
        { eventType: 'purchase', amount: '850.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '1234', merchant: 'FARMACIA' },
        accounts,
        aliases,
      ),
    ).toEqual({ type: 'expense', amount: 850, date: '2026-11-29', account_id: 'pop', transfer_to_account_id: null, description: 'FARMACIA' })
  })

  it('digits learned for an account (aliases) also suggest it', () => {
    expect(prefillFromEvent({ eventType: 'purchase', amount: '1.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '5555' }, accounts, aliases).account_id)
      .toBe('qik')
  })

  it('money in is income; money out to another account is a transfer with its destination', () => {
    expect(prefillFromEvent({ eventType: 'transfer_in', amount: '10.00', currency: 'DOP', occurredOn: '2026-11-29' }, accounts, []).type).toBe('income')
    expect(
      prefillFromEvent(
        { eventType: 'transfer_out', amount: '10.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '1234', counterpartyLast4: '2172' },
        accounts,
        [],
      ),
    ).toMatchObject({ type: 'transfer', account_id: 'pop', transfer_to_account_id: 'qik' })
  })

  it('no suggestion when the digits match none, several, or only an archived account', () => {
    expect(prefillFromEvent({ eventType: 'purchase', amount: '1.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '0000' }, accounts, []).account_id).toBe('')
    expect(prefillFromEvent({ eventType: 'purchase', amount: '1.00', currency: 'DOP', occurredOn: '2026-11-29', accountLast4: '9999' }, accounts, []).account_id).toBe('')
  })
})

describe('reviewItemKind and partitionReviewRows', () => {
  const makeRow = (
    id: string,
    overrides: Partial<{ status: string; reason: string | null; event: unknown }> = {},
  ) => ({
    id,
    status: overrides.status ?? 'needs_review',
    reason: overrides.reason ?? null,
    subject: 'Correo',
    received_at: '2026-11-30T14:00:00Z',
    event:
      overrides.event !== undefined
        ? overrides.event
        : { amount: '500.00', currency: 'DOP', merchant: 'COMERCIO' },
  })

  it('classifies actionable bank drafts vs informative/unreadable notices', () => {
    expect(reviewItemKind(makeRow('1'))).toBe('draft')
    expect(reviewItemKind(makeRow('2', { reason: 'declined' }))).toBe('notice')
    expect(reviewItemKind(makeRow('3', { reason: 'schedule_notice' }))).toBe('notice')
    expect(reviewItemKind(makeRow('4', { status: 'failed', event: null }))).toBe('notice')
    expect(reviewItemKind(makeRow('5', { status: 'unknown_template', event: null }))).toBe('notice')
    expect(reviewItemKind(makeRow('6', { event: { merchant: 'Sin monto' } }))).toBe('notice')
  })

  it('allows manual entry only on unknown_template and failed notices', () => {
    expect(canAnnotateNotice({ status: 'unknown_template', reason: null })).toBe(true)
    expect(canAnnotateNotice({ status: 'failed', reason: null })).toBe(true)
    expect(canAnnotateNotice({ status: 'needs_review', reason: 'declined' })).toBe(false)
  })

  it('partitions rows preserving relative order', () => {
    const rows = [
      makeRow('d1'),
      makeRow('n1', { reason: 'declined' }),
      makeRow('d2'),
      makeRow('n2', { status: 'failed', event: null }),
    ]
    const { drafts, notices } = partitionReviewRows(rows)
    expect(drafts.map((r) => r.id)).toEqual(['d1', 'd2'])
    expect(notices.map((r) => r.id)).toEqual(['n1', 'n2'])
  })
})

describe('swipe axis and action thresholds', () => {
  it('stays unlocked under jitter and separates horizontal vs vertical gestures', () => {
    expect(detectSwipeAxis(4, 3)).toBeNull()
    expect(detectSwipeAxis(24, 8)).toBe('horizontal')
    expect(detectSwipeAxis(-24, 10)).toBe('horizontal')
    expect(detectSwipeAxis(10, 24)).toBe('vertical')
  })

  it('triggers left/right actions only past threshold and when right swipe is allowed', () => {
    expect(resolveSwipeAction(-60, 360, { allowRight: true })).toBeNull()
    expect(resolveSwipeAction(-105, 360, { allowRight: true })).toBe('left')
    expect(resolveSwipeAction(105, 360, { allowRight: true })).toBe('right')
    expect(resolveSwipeAction(105, 360, { allowRight: false })).toBeNull()
  })
})
