import { describe, expect, it } from 'vitest'
import { aliasFromRecipient, signRequest, SIGNATURE_TOLERANCE_S, verifyRequest } from './webhook-signature'

const SECRET = 'test-secret-not-real'
const body = new TextEncoder().encode('Subject: hola\r\n\r\ncuerpo')
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0)

describe('webhook signature', () => {
  it('accepts what the Worker signed', async () => {
    const headers = new Headers(await signRequest(SECRET, 'k3f9a8b2c1d4@ybankapp.com', body, NOW))
    expect(await verifyRequest(SECRET, headers, body, NOW + 1000)).toEqual({ ok: true, recipient: 'k3f9a8b2c1d4@ybankapp.com' })
  })

  it('rejects a changed body, recipient, secret or an old request', async () => {
    const signed = await signRequest(SECRET, 'k3f9a8b2c1d4@ybankapp.com', body, NOW)
    const other = new TextEncoder().encode('Subject: otro\r\n\r\ncuerpo')
    expect(await verifyRequest(SECRET, new Headers(signed), other, NOW)).toEqual({ ok: false, reason: 'bad signature' })
    expect(await verifyRequest(SECRET, new Headers({ ...signed, 'x-ybank-recipient': 'aaaaaaaaaaaa@ybankapp.com' }), body, NOW))
      .toEqual({ ok: false, reason: 'bad signature' })
    expect(await verifyRequest('otro-secreto', new Headers(signed), body, NOW)).toEqual({ ok: false, reason: 'bad signature' })
    expect(await verifyRequest(SECRET, new Headers(signed), body, NOW + (SIGNATURE_TOLERANCE_S + 1) * 1000))
      .toEqual({ ok: false, reason: 'stale signature' })
    expect(await verifyRequest(SECRET, new Headers(), body, NOW)).toEqual({ ok: false, reason: 'missing signature headers' })
    expect(await verifyRequest('', new Headers(signed), body, NOW)).toEqual({ ok: false, reason: 'server has no signing secret' })
  })

  it('reads our 12-character alias from the recipient', () => {
    expect(aliasFromRecipient('K3F9A8B2C1D4@ybankapp.com')).toBe('k3f9a8b2c1d4')
    expect(aliasFromRecipient('k3f9a8b2c1d4+gmail@ybankapp.com')).toBe('k3f9a8b2c1d4')
    expect(aliasFromRecipient('admin@ybankapp.com')).toBeNull()
    expect(aliasFromRecipient('')).toBeNull()
  })
})
