import { parseEmail } from '../../../src/features/ingestion/core/parse.ts'
import type { BankAdapter } from '../../../src/features/ingestion/core/banks/adapter.ts'
import type { ParseResult } from '../../../src/features/ingestion/core/schema.ts'

/**
 * process-emails (doc 06 §3): take a batch from the queue, parse each raw email with
 * ingestion-core and hand the verdict to ingest_bank_transaction(), which records or sends to
 * review and acknowledges the message in the same transaction. A failure on one email is
 * reported and left in the queue (it comes back after the visibility timeout); the others go on.
 *
 * Raw .eml files are only kept while an email is pending in the user's inbox; once recorded,
 * ignored, or resolved by the user, process-emails removes the file from Storage and clears
 * storage_path (owner's decision, 2026-12-04).
 */

export interface QueuedEmail {
  msg_id: number
  email_id: string
  storage_path: string
  attempt: number
}

export interface StaleRawEmail {
  email_id: string
  storage_path: string
}

export interface ProcessDeps {
  readBatch(qty: number): Promise<QueuedEmail[]>
  download(path: string): Promise<Uint8Array>
  ingest(emailId: string, result: ParseResult, msgId: number): Promise<string>
  reportError(emailId: string, message: string): Promise<void>
  /** Deletes the stored raw email. */
  remove(path: string): Promise<void>
  /** Lists already-settled emails whose raw .eml still exists in Storage. */
  listStaleRaw?(qty: number): Promise<StaleRawEmail[]>
  /** Marks storage_path = NULL after Storage deletion succeeded. */
  markRawDeleted?(emailIds: string[]): Promise<void>
}

export interface BatchSummary {
  read: number
  statuses: Record<string, number>
  errors: number
  /** Raw emails that had to be deleted and could not be (they are logged by the caller). */
  discardErrors?: number
  /** Stale raw emails cleaned up during the sweep. */
  cleaned?: number
}

/**
 * Emails YBank must not keep once classified: an access notice can carry a temporary password
 * ("Tu clave temporal es: …"). Kept as an explicit safeguard even though settled emails now
 * delete their raw file as well.
 */
export const DISCARD_RAW_REASONS: ReadonlySet<string> = new Set(['security_notice'])

const SETTLED_STATUSES: ReadonlySet<string> = new Set(['recorded', 'ignored', 'dismissed'])

export async function processBatch(deps: ProcessDeps, adapters: readonly BankAdapter[], qty = 10): Promise<BatchSummary> {
  const batch = await deps.readBatch(qty)
  const summary: BatchSummary = { read: batch.length, statuses: {}, errors: 0 }
  const deletedIds: string[] = []
  const handled = new Set<string>()

  const removeRaw = async (emailId: string, path: string): Promise<boolean> => {
    try {
      await deps.remove(path)
      deletedIds.push(emailId)
      return true
    } catch {
      summary.discardErrors = (summary.discardErrors ?? 0) + 1
      return false
    }
  }

  for (const item of batch) {
    try {
      const raw = await deps.download(item.storage_path)
      const { result } = await parseEmail(raw, adapters)
      const status = await deps.ingest(item.email_id, result, item.msg_id)
      summary.statuses[status] = (summary.statuses[status] ?? 0) + 1
      if (
        SETTLED_STATUSES.has(status) ||
        (result.status === 'ignored' && Boolean(result.reason && DISCARD_RAW_REASONS.has(result.reason)))
      ) {
        handled.add(item.email_id)
        await removeRaw(item.email_id, item.storage_path)
      }
    } catch (error) {
      summary.errors += 1
      const message = error instanceof Error ? error.message : String(error)
      await deps.reportError(item.email_id, message).catch(() => undefined)
    }
  }

  if (deps.listStaleRaw) {
    try {
      const stale = await deps.listStaleRaw(50)
      let sweepCleaned = 0
      for (const item of stale) {
        if (handled.has(item.email_id)) continue
        if (await removeRaw(item.email_id, item.storage_path)) {
          sweepCleaned += 1
        }
      }
      if (sweepCleaned > 0) summary.cleaned = sweepCleaned
    } catch {
      summary.discardErrors = (summary.discardErrors ?? 0) + 1
    }
  }

  if (deletedIds.length > 0 && deps.markRawDeleted) {
    await deps.markRawDeleted(deletedIds).catch(() => {
      summary.discardErrors = (summary.discardErrors ?? 0) + 1
    })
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
