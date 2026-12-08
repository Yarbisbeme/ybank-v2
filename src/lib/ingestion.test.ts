import { describe, expect, it } from 'vitest'
import { forwardingStatus, ingestionAddress, isGmailConfirmationUrl } from './ingestion'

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
    expect(forwardingStatus([confirmation])).toEqual({
      kind: 'gmail_confirmation',
      at: confirmation.received_at,
      confirmationUrl: null,
    })
  })

  // Button "Confirmar en Gmail" (doc 06 §3.3, backend #96): the link of the newest confirmation.
  it('Gmail confirmation with its link: the newest valid link is offered', () => {
    const older = { ...confirmation, received_at: '2026-11-30T08:00:00Z', confirmation_url: 'https://mail.google.com/mail/vf-old' }
    const newer = { ...confirmation, received_at: '2026-11-30T11:00:00Z', confirmation_url: 'https://mail-settings.google.com/mail/vf-new' }
    expect(forwardingStatus([older, newer])).toMatchObject({
      kind: 'gmail_confirmation',
      confirmationUrl: 'https://mail-settings.google.com/mail/vf-new',
    })
  })

  it('a link that is not a Gmail confirmation is never offered', () => {
    const bad = { ...confirmation, confirmation_url: 'https://evil.example/mail/x' }
    expect(forwardingStatus([bad])).toMatchObject({ kind: 'gmail_confirmation', confirmationUrl: null })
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

  it('a new forwarding after bank emails: its confirmation is offered (prod, 2026-12-08)', () => {
    const fresh = { ...confirmation, received_at: '2026-12-08T15:28:00Z', confirmation_url: 'https://mail-settings.google.com/mail/vf-new' }
    expect(
      forwardingStatus([bankEmail('2026-12-07T23:35:00Z'), bankEmail('2026-12-04T15:10:00Z'), fresh]),
    ).toEqual({ kind: 'gmail_confirmation', at: fresh.received_at, confirmationUrl: 'https://mail-settings.google.com/mail/vf-new' })
  })

  it('an old confirmation link from before the last bank email is never offered again', () => {
    const old = { ...confirmation, received_at: '2026-11-30T08:00:00Z', confirmation_url: 'https://mail.google.com/mail/vf-old' }
    const fresh = { ...confirmation, received_at: '2026-12-08T15:28:00Z' }
    expect(forwardingStatus([old, bankEmail('2026-12-01T09:00:00Z'), fresh])).toMatchObject({
      kind: 'gmail_confirmation',
      confirmationUrl: null,
    })
  })
})

describe('isGmailConfirmationUrl', () => {
  it('only https Gmail settings links under /mail/', () => {
    expect(isGmailConfirmationUrl('https://mail-settings.google.com/mail/vf-abc')).toBe(true)
    expect(isGmailConfirmationUrl('https://mail.google.com/mail/vf-abc')).toBe(true)
    expect(isGmailConfirmationUrl('http://mail.google.com/mail/vf-abc')).toBe(false)
    expect(isGmailConfirmationUrl('https://mail.google.com.evil.example/mail/x')).toBe(false)
    expect(isGmailConfirmationUrl('https://mail.google.com/other')).toBe(false)
    expect(isGmailConfirmationUrl('javascript:alert(1)')).toBe(false)
    expect(isGmailConfirmationUrl(null)).toBe(false)
  })
})
