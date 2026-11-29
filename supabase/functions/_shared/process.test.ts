import { describe, expect, it } from 'vitest'
import { hasBearer, processBatch, type ProcessDeps, type QueuedEmail } from './process'
import { ADAPTERS } from '../../../src/features/ingestion/core/banks'
import { GMAIL_FORWARDING_REASON } from '../../../src/features/ingestion/core/banks/gmail-forwarding'
import type { ParseResult } from '../../../src/features/ingestion/core/schema'

// Synthetic emails (AGENTS.md §8).
const eml = (from: string, subject: string) =>
  new TextEncoder().encode(`From: ${from}\r\nSubject: ${subject}\r\nMessage-ID: <x@test>\r\n\r\nhola`)

const FILES: Record<string, Uint8Array> = {
  'a/bank.eml': eml('alertas@demo-bank.test', 'Consumo aprobado'),
  'a/gmail.eml': eml('forwarding-noreply@google.com', '(#123456789) Confirmación de reenvío de Gmail'),
}

function fakeDeps(queue: QueuedEmail[]) {
  const ingested: Array<{ emailId: string; result: ParseResult; msgId: number }> = []
  const errors: Array<[string, string]> = []
  const deps: ProcessDeps = {
    readBatch: async (qty) => queue.slice(0, qty),
    download: async (path) => {
      const file = FILES[path]
      if (!file) throw new Error(`object not found: ${path}`)
      return file
    },
    ingest: async (emailId, result, msgId) => {
      ingested.push({ emailId, result, msgId })
      return result.status === 'parsed' ? 'recorded' : result.status
    },
    reportError: async (emailId, message) => void errors.push([emailId, message]),
  }
  return { deps, ingested, errors }
}

describe('processBatch', () => {
  it('parses each queued email and hands the verdict to the database', async () => {
    const { deps, ingested } = fakeDeps([
      { msg_id: 1, email_id: 'e1', storage_path: 'a/bank.eml', attempt: 1 },
      { msg_id: 2, email_id: 'e2', storage_path: 'a/gmail.eml', attempt: 1 },
    ])
    const summary = await processBatch(deps, ADAPTERS)
    expect(summary).toEqual({ read: 2, statuses: { unknown_template: 1, ignored: 1 }, errors: 0 })
    // No bank adapters yet: a bank email is never recorded.
    expect(ingested[0]).toMatchObject({ emailId: 'e1', msgId: 1, result: { status: 'unknown_template', reason: 'unknown sender demo-bank.test' } })
    expect(ingested[1]).toMatchObject({ emailId: 'e2', msgId: 2, result: { status: 'ignored', reason: GMAIL_FORWARDING_REASON } })
  })

  it('reports a failing email and goes on with the rest (it stays queued for a retry)', async () => {
    const { deps, ingested, errors } = fakeDeps([
      { msg_id: 1, email_id: 'e1', storage_path: 'a/missing.eml', attempt: 2 },
      { msg_id: 2, email_id: 'e2', storage_path: 'a/bank.eml', attempt: 1 },
    ])
    const summary = await processBatch(deps, ADAPTERS)
    expect(summary).toEqual({ read: 2, statuses: { unknown_template: 1 }, errors: 1 })
    expect(errors).toEqual([['e1', 'object not found: a/missing.eml']])
    expect(ingested.map((i) => i.emailId)).toEqual(['e2'])
  })

  it('an empty queue does nothing', async () => {
    expect(await processBatch(fakeDeps([]).deps, ADAPTERS)).toEqual({ read: 0, statuses: {}, errors: 0 })
  })
})

describe('hasBearer', () => {
  const req = (auth?: string) => new Request('https://x', { headers: auth ? { authorization: auth } : {} })
  it('accepts only the exact secret', () => {
    expect(hasBearer(req('Bearer s3cret'), 's3cret')).toBe(true)
    expect(hasBearer(req('Bearer s3creT'), 's3cret')).toBe(false)
    expect(hasBearer(req(), 's3cret')).toBe(false)
    expect(hasBearer(req('Bearer '), '')).toBe(false)
  })
})
