import type { DecodedEmail } from '../mime/decode.ts'
import type { EmailDocument } from '../document/normalize.ts'
import type { BankEvent, TraceEntry } from '../schema.ts'

/**
 * One adapter per bank (doc 06 §4, Strategy). Rules live per TEMPLATE, never globally: a rule
 * written for one bank must not be able to capture data in another bank's email (the core flaw
 * of the n8n parser).
 */

export interface TemplateMatch {
  templateId: string
}

export type ExtractResult =
  | { kind: 'event'; event: Omit<BankEvent, 'bankId' | 'templateId'>; trace: TraceEntry[]; confidence: number }
  | { kind: 'ignored'; reason: string; trace: TraceEntry[]; actionUrl?: string }
  /** Nothing to record on its own, but the person has something to do (a statement to review). */
  | { kind: 'review'; reason: string; trace: TraceEntry[] }

export interface BankAdapter {
  bankId: string
  /** Sender domains the bank uses (checked against the From address). */
  senderDomains: string[]
  /** Which of this bank's templates the email is, or null when none matches. */
  identify(email: DecodedEmail, doc: EmailDocument): TemplateMatch | null
  /** Extract the event (or say why the email is not a movement: OTP, promotion…). */
  extract(templateId: string, email: DecodedEmail, doc: EmailDocument): ExtractResult | null
}
