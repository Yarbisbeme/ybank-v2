import { z } from 'zod'

/**
 * What the parser produces from one bank email (docs/arquitectura/06 §4). It is the contract
 * between ingestion-core and the database (ingest_bank_transaction): nothing malformed leaves
 * the parser.
 */

export const EVENT_TYPES = [
  'purchase', // card or account purchase
  'transfer_out', // money sent
  'transfer_in', // money received
  'card_payment', // payment to a credit card
  'reversal', // refund / reversal of a purchase
  'fee', // bank charge, interest
  'bill_payment', // service or recurring payment debited from an account
  'cash_withdrawal', // ATM withdrawal: money moves from the account to the user's cash
  'informative', // interest paid, balance notice… (never recorded on its own: goes to review)
] as const
export type EventType = (typeof EVENT_TYPES)[number]

const decimal = z.string().regex(/^\d+\.\d{2}$/, 'decimal with two places')
const last4 = z.string().regex(/^\d{4}$/, 'four digits')
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

export const bankEventSchema = z
  .object({
    bankId: z.string().min(1),
    templateId: z.string().min(1),
    eventType: z.enum(EVENT_TYPES),
    amount: decimal.refine((v) => Number(v) > 0, 'amount must be positive'),
    currency: z.enum(['DOP', 'USD']),
    occurredOn: isoDate,
    occurredAt: hhmm.optional(),
    /** Account or card the email is about (last 4 digits). */
    accountLast4: last4.optional(),
    /** The other side of a transfer or card payment, when the email shows it. */
    counterpartyLast4: last4.optional(),
    counterpartyName: z.string().min(1).max(120).optional(),
    merchant: z.string().min(1).max(120).optional(),
    reference: z.string().min(1).max(64).optional(),
    /** Tax the bank reports having charged (DGII), when the email shows it. */
    taxCharged: decimal.optional(),
  })
  .strict()

export type BankEvent = z.infer<typeof bankEventSchema>

export type ParseStatus = 'parsed' | 'ignored' | 'needs_review' | 'unknown_template'

export interface TraceEntry {
  field: string
  rule: string
  value?: string
}

export interface ParseResult {
  status: ParseStatus
  event?: BankEvent
  /** 0..1; only high confidence is recorded without review (doc 06 §5). */
  confidence: number
  parserVersion: string
  bankId?: string
  templateId?: string
  /** Why an email was ignored (OTP, promotion…) or sent to review. */
  reason?: string
  /** A link the user must open (Gmail's forwarding confirmation; Google hosts only). */
  actionUrl?: string
  trace: TraceEntry[]
  /** What the email says, as plain text, for the inbox's "Ver correo"; absent for security notices. */
  bodyText?: string
}
