import { describe, expect, it } from 'vitest'
import { bankEventSchema } from './schema'

// Fictitious event (AGENTS.md §8: never real bank data).
const event = {
  bankId: 'demo-bank',
  templateId: 'purchase-v1',
  eventType: 'purchase',
  amount: '1250.00',
  currency: 'DOP',
  occurredOn: '2026-11-25',
  occurredAt: '14:05',
  accountLast4: '1234',
  merchant: 'Supermercado Demo',
}

describe('bankEventSchema', () => {
  it('accepts a well-formed event', () => {
    expect(bankEventSchema.safeParse(event).success).toBe(true)
  })

  it('rejects malformed events instead of letting them reach the database', () => {
    const bad: Array<[string, Record<string, unknown>]> = [
      ['zero amount', { amount: '0.00' }],
      ['float amount', { amount: 1250 }],
      ['three decimals', { amount: '12.345' }],
      ['unknown currency', { currency: 'EUR' }],
      ['bad date', { occurredOn: '25/11/2026' }],
      ['bad time', { occurredAt: '25:00' }],
      ['last 4 not four digits', { accountLast4: '12345' }],
      ['unknown event type', { eventType: 'gift' }],
      ['unexpected field', { password: 'x' }],
    ]
    for (const [label, patch] of bad) expect(bankEventSchema.safeParse({ ...event, ...patch }).success, label).toBe(false)
  })
})
