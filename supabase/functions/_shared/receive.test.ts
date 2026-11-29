import { describe, expect, it } from 'vitest'
import { handleReceive, MAX_EMAIL_BYTES, type ReceiveArgs, type ReceiveDeps } from './receive'
import { signRequest } from '../../../src/features/ingestion/core/webhook-signature'

const SECRET = 'test-secret-not-real'
const NOW = Date.UTC(2026, 10, 29, 12, 0, 0)
const ALIAS = 'k3f9a8b2c1d4'
// Synthetic email (AGENTS.md §8).
const RAW = [
  'From: Banco Demo <alertas@demo-bank.test>',
  `To: ${ALIAS}@ybankapp.com`,
  'Subject: Consumo aprobado',
  'Date: Wed, 25 Nov 2026 14:05:00 -0400',
  'Message-ID: <m1@demo-bank.test>',
  '',
  'Monto: RD$ 1,250.00',
].join('\r\n')

function fakeDeps(known = true) {
  const stored = new Map<string, Uint8Array>()
  const calls: ReceiveArgs[] = []
  const deps: ReceiveDeps = {
    secret: SECRET,
    now: () => NOW,
    storeRaw: async (path, raw) => void stored.set(path, raw),
    removeRaw: async (path) => void stored.delete(path),
    receive: async (args) => {
      calls.push(args)
      return known ? { emailId: 'e1', isNew: calls.length === 1 } : null
    },
  }
  return { deps, stored, calls }
}

async function signedRequest(body: string, recipient = `${ALIAS}@ybankapp.com`, init: RequestInit = {}) {
  const bytes = new TextEncoder().encode(body)
  return new Request('https://x/receive-email', {
    method: 'POST',
    headers: await signRequest(SECRET, recipient, bytes, NOW),
    body: bytes,
    ...init,
  })
}

describe('handleReceive', () => {
  it('stores the raw email, registers and queues it', async () => {
    const { deps, stored, calls } = fakeDeps()
    const res = await handleReceive(await signedRequest(RAW), deps)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ emailId: 'e1', isNew: true })
    expect(calls).toEqual([
      {
        alias: ALIAS,
        dedupeKey: 'm1@demo-bank.test',
        from: 'alertas@demo-bank.test',
        subject: 'Consumo aprobado',
        sentAt: '2026-11-25T18:05:00.000Z',
        storagePath: expect.stringMatching(new RegExp(`^${ALIAS}/[0-9a-f]{64}\\.eml$`)),
      },
    ])
    expect(new TextDecoder().decode(stored.get(calls[0].storagePath))).toBe(RAW)
  })

  it('answers 200 to a repeated delivery (same row, not queued again)', async () => {
    const { deps } = fakeDeps()
    await handleReceive(await signedRequest(RAW), deps)
    const again = await handleReceive(await signedRequest(RAW), deps)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ emailId: 'e1', isNew: false })
  })

  it('uses the content hash when the email has no Message-ID', async () => {
    const { deps, calls } = fakeDeps()
    await handleReceive(await signedRequest(RAW.replace('Message-ID: <m1@demo-bank.test>\r\n', '')), deps)
    expect(calls[0].dedupeKey).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('rejects unsigned, tampered and oversized requests before storing anything', async () => {
    const { deps, stored, calls } = fakeDeps()
    const unsigned = new Request('https://x', { method: 'POST', body: RAW })
    expect((await handleReceive(unsigned, deps)).status).toBe(401)

    const signed = await signedRequest(RAW)
    const tampered = new Request('https://x', { method: 'POST', headers: signed.headers, body: RAW.replace('1,250', '9,250') })
    expect((await handleReceive(tampered, deps)).status).toBe(401)

    const big = new Request('https://x', { method: 'POST', headers: { 'content-length': String(MAX_EMAIL_BYTES + 1) }, body: 'x' })
    expect((await handleReceive(big, deps)).status).toBe(413)
    expect((await handleReceive(new Request('https://x'), deps)).status).toBe(405)
    expect(stored.size).toBe(0)
    expect(calls).toHaveLength(0)
  })

  it('rejects recipients that are not ours, and removes the raw copy of an unassigned alias', async () => {
    const { deps, stored } = fakeDeps()
    expect((await handleReceive(await signedRequest(RAW, 'admin@ybankapp.com'), deps)).status).toBe(404)

    const unknown = fakeDeps(false)
    expect((await handleReceive(await signedRequest(RAW), unknown.deps)).status).toBe(404)
    expect(unknown.stored.size).toBe(0)
    expect(stored.size).toBe(0)
  })
})
