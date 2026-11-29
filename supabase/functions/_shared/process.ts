import { parseEmail } from '../../../src/features/ingestion/core/parse.ts'
import type { BankAdapter } from '../../../src/features/ingestion/core/banks/adapter.ts'
import type { ParseResult } from '../../../src/features/ingestion/core/schema.ts'

/**
 * process-emails (doc 06 §3): take a batch from the queue, parse each raw email with
 * ingestion-core and hand the verdict to ingest_bank_transaction(), which records or sends to
 * review and acknowledges the message in the same transaction. A failure on one email is
 * reported and left in the queue (it comes back after the visibility timeout); the others go on.
 */

export interface QueuedEmail {
  msg_id: number
  email_id: string
  storage_path: string
  attempt: number
}

export interface ProcessDeps {
  readBatch(qty: number): Promise<QueuedEmail[]>
  download(path: string): Promise<Uint8Array>
  ingest(emailId: string, result: ParseResult, msgId: number): Promise<string>
  reportError(emailId: string, message: string): Promise<void>
}

export interface BatchSummary {
  read: number
  statuses: Record<string, number>
  errors: number
}

export async function processBatch(deps: ProcessDeps, adapters: readonly BankAdapter[], qty = 10): Promise<BatchSummary> {
  const batch = await deps.readBatch(qty)
  const summary: BatchSummary = { read: batch.length, statuses: {}, errors: 0 }
  for (const item of batch) {
    try {
      const raw = await deps.download(item.storage_path)
      const { result } = await parseEmail(raw, adapters)
      const status = await deps.ingest(item.email_id, result, item.msg_id)
      summary.statuses[status] = (summary.statuses[status] ?? 0) + 1
    } catch (error) {
      summary.errors += 1
      const message = error instanceof Error ? error.message : String(error)
      await deps.reportError(item.email_id, message).catch(() => undefined)
    }
  }
  return summary
}

/** Constant-time check of "Authorization: Bearer <secret>" (the cron job's credential). */
export function hasBearer(req: Request, secret: string): boolean {
  const given = req.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret}`
  if (!secret || given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}
