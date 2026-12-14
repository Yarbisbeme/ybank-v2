import { describe, expect, it } from 'vitest'
import { forwardEmail, MAX_EMAIL_BYTES, type IncomingEmail } from './index'
import { decodeEmail } from '../../../src/features/ingestion/core/mime/decode'
import { verifyRequest } from '../../../src/features/ingestion/core/webhook-signature'

const SECRET = 'test-secret-not-real'
const ENV = { RECEIVE_URL: 'https://example.test/functions/v1/receive-email', INGEST_WEBHOOK_SECRET: SECRET }
const RAW = 'From: alertas@demo-bank.test\r\nSubject: Consumo\r\n\r\nhola'

function email(raw = RAW, rawSize = raw.length) {
  const rejected: string[] = []
  const message: IncomingEmail = {
    to: 'k3f9a8b2c1d4@ybankapp.com',
    raw: new Response(raw).body as ReadableStream<Uint8Array>,
    rawSize,
    setReject: (reason) => void rejected.push(reason),
  }
  return { message, rejected }
}

function server(status: number) {
  const requests: Request[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    requests.push(new Request(url, init))
    return new Response(null, { status })
  }) as unknown as typeof fetch
  return { fetcher, requests }
}

describe('forwardEmail', () => {
  it('posts the raw email, signed for its recipient', async () => {
    const { message, rejected } = email()
    const { fetcher, requests } = server(201)
    await forwardEmail(message, ENV, fetcher)
    expect(rejected).toEqual([])
    expect(requests).toHaveLength(1)
    const body = new Uint8Array(await requests[0].arrayBuffer())
    expect(new TextDecoder().decode(body)).toBe(RAW)
    expect(await verifyRequest(SECRET, requests[0].headers, body, Date.now())).toEqual({ ok: true, recipient: 'k3f9a8b2c1d4@ybankapp.com' })
  })

  it('bounces an unknown recipient', async () => {
    const { message, rejected } = email()
    await forwardEmail(message, ENV, server(404).fetcher)
    expect(rejected).toEqual(['Unknown recipient'])
  })

  it('fails loudly on other errors so the sender retries', async () => {
    const { message, rejected } = email()
    await expect(forwardEmail(message, ENV, server(500).fetcher)).rejects.toThrow('receive-email answered 500')
    expect(rejected).toEqual([])
  })

  it('sends only the marked, signed headers of an email too big to be read: no bounce, no silence', async () => {
    const { message, rejected } = email(RAW, MAX_EMAIL_BYTES + 1)
    const { fetcher, requests } = server(201)
    await forwardEmail(message, ENV, fetcher)
    expect(rejected).toEqual([])
    expect(requests).toHaveLength(1)
    const body = new Uint8Array(await requests[0].arrayBuffer())
    expect((await verifyRequest(SECRET, requests[0].headers, body, Date.now())).ok).toBe(true)
    expect(await decodeEmail(body)).toMatchObject({ oversized: true, fromAddress: 'alertas@demo-bank.test', subject: 'Consumo' })
    expect(new TextDecoder().decode(body)).not.toContain('hola')
  })

  it('still bounces an oversized email for an unknown recipient', async () => {
    const { message, rejected } = email(RAW, MAX_EMAIL_BYTES + 1)
    await forwardEmail(message, ENV, server(404).fetcher)
    expect(rejected).toEqual(['Unknown recipient'])
  })
})
