import { describe, expect, it } from 'vitest'
import { PENDING_REVIEW_STATUSES, prefillFromEvent, reasonText, reviewItemView } from './review-queue'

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
