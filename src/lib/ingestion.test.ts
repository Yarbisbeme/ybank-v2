import { describe, expect, it } from 'vitest'
import { forwardingStatus, ingestionAddress } from './ingestion'

// "Tu correo de YBank" (doc 06 §3.3): the address to forward bank emails to, and an honest
// status of the forwarding built only from what arrived (never claims more).

describe('ingestionAddress', () => {
  it('alias at the app domain', () => {
    expect(ingestionAddress('ab12cd34ef56', 'ybankapp.com')).toBe('ab12cd34ef56@ybankapp.com')
  })

  it('no alias yet: nothing to show', () => {
    expect(ingestionAddress(null, 'ybankapp.com')).toBeNull()
    expect(ingestionAddress('', 'ybankapp.com')).toBeNull()
  })
})

describe('forwardingStatus', () => {
  const confirmation = { received_at: '2026-11-30T10:00:00Z', reason: 'gmail_forwarding_confirmation' }
  const bankEmail = (at: string) => ({ received_at: at, reason: null })

  it('nothing arrived: waiting for the first email', () => {
    expect(forwardingStatus([])).toEqual({ kind: 'waiting' })
  })

  it('only Gmail confirmation arrived: the next step is confirming in Gmail', () => {
    expect(forwardingStatus([confirmation])).toEqual({ kind: 'gmail_confirmation', at: confirmation.received_at })
  })

  it('bank emails arrive: when the last one came (the confirmation does not count)', () => {
    expect(
      forwardingStatus([
        bankEmail('2026-11-30T09:00:00Z'),
        confirmation,
        bankEmail('2026-11-30T12:00:00Z'),
      ]),
    ).toEqual({ kind: 'receiving', lastReceivedAt: '2026-11-30T12:00:00Z' })
  })
})
