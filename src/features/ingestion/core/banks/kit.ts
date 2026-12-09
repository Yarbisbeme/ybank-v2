import type { DecodedEmail } from '../mime/decode.ts'
import { findValue, type EmailDocument } from '../document/normalize.ts'
import { parseMoney, type CurrencyCode } from '../values/money.ts'
import { parseDate, parseTime, type DateFormat } from '../values/dates.ts'
import type { BankEvent, EventType, TraceEntry } from '../schema.ts'
import type { BankAdapter, ExtractResult } from './adapter.ts'

/**
 * Small toolkit for bank adapters (doc 06 §4): a bank is a list of templates, each one says how
 * to recognise its emails and where each field comes from. Every value read leaves a trace entry
 * (which rule, which raw text), so a wrong field can be debugged without guessing.
 */

export interface Ctx {
  email: DecodedEmail
  doc: EmailDocument
  /** Visible text, one block per line. */
  text: string
  trace: TraceEntry[]
}

export interface Template {
  id: string
  matches(ctx: Ctx): boolean
  extract(ctx: Ctx): ExtractResult | null
}

function context(email: DecodedEmail, doc: EmailDocument): Ctx {
  return { email, doc, text: doc.lines.join('\n'), trace: [] }
}

export function defineBank(bankId: string, senderDomains: string[], templates: Template[]): BankAdapter {
  return {
    bankId,
    senderDomains,
    identify(email, doc) {
      const ctx = context(email, doc)
      const template = templates.find((t) => t.matches(ctx))
      return template ? { templateId: template.id } : null
    },
    extract(templateId, email, doc) {
      const template = templates.find((t) => t.id === templateId)
      return template ? template.extract(context(email, doc)) : null
    },
  }
}

/** Value of the first matching label ("Monto", "Monto RD$"…). */
export function label(ctx: Ctx, field: string, labels: string[]): string | undefined {
  const pair = findValue(ctx.doc, labels)
  if (!pair?.value) return undefined
  ctx.trace.push({ field, rule: `label:${pair.label}`, value: pair.value })
  return pair.value
}

/** First capture group of a pattern over the visible text. */
export function grab(ctx: Ctx, field: string, pattern: RegExp): string | undefined {
  const value = ctx.text.match(pattern)?.[1]?.trim()
  if (!value) return undefined
  ctx.trace.push({ field, rule: `text:${pattern.source.slice(0, 60)}`, value })
  return value
}

const plain = (s: string) => s.normalize('NFKC').replace(/[:：]\s*$/, '').trim().toLowerCase()

/** Value on the line below a line that is only its label ("Monto:" then "DOP 150.00"). */
export function below(ctx: Ctx, field: string, labels: string[]): string | undefined {
  const wanted = labels.map(plain)
  const lines = ctx.doc.lines
  for (let i = 0; i < lines.length - 1; i++) {
    if (!wanted.includes(plain(lines[i]))) continue
    const value = lines[i + 1].trim()
    if (!value) return undefined
    ctx.trace.push({ field, rule: `below:${lines[i].trim()}`, value })
    return value
  }
  return undefined
}

/**
 * Column tables: a run of header lines ("Monto", "Fecha", "Estatus") followed by one value line
 * per header, in the same order. `headers` lists every header the bank uses, so the run is found
 * whatever subset an email has.
 */
export function column(ctx: Ctx, field: string, header: string, headers: string[]): string | undefined {
  const known = headers.map(plain)
  const lines = ctx.doc.lines
  for (let i = 0; i < lines.length; i++) {
    if (!known.includes(plain(lines[i]))) continue
    let end = i
    while (end < lines.length && known.includes(plain(lines[end]))) end++
    const k = lines.slice(i, end).map(plain).indexOf(plain(header))
    const value = k >= 0 ? lines[end + k]?.trim() : undefined
    if (value) {
      ctx.trace.push({ field, rule: `column:${header}`, value })
      return value
    }
    i = end
  }
  return undefined
}

export const subject = (ctx: Ctx, pattern: RegExp) => pattern.test(ctx.email.subject)

/** Last four digits of a masked or full account/card number ("***2822", "53*****7108", "1234567890"). */
export function last4(raw: string | undefined): string | undefined {
  const digits = raw?.replace(/\D/g, '') ?? ''
  return digits.length >= 4 ? digits.slice(-4) : undefined
}

export function date(raw: string | undefined, format: DateFormat): string | undefined {
  return raw ? (parseDate(raw, format) ?? undefined) : undefined
}

export function time(raw: string | undefined): string | undefined {
  return raw ? (parseTime(raw) ?? undefined) : undefined
}

/**
 * Date and time from the email's Date header, in Dominican time (UTC-4, no daylight saving),
 * for templates whose body does not say when the movement happened.
 */
export function sentInRd(ctx: Ctx): { occurredOn?: string; occurredAt?: string } {
  if (!ctx.email.sentAt) return {}
  const rd = new Date(new Date(ctx.email.sentAt).getTime() - 4 * 3600 * 1000).toISOString()
  ctx.trace.push({ field: 'occurredOn', rule: 'header:date', value: ctx.email.sentAt })
  return { occurredOn: rd.slice(0, 10), occurredAt: rd.slice(11, 16) }
}

type Draft = Partial<Omit<BankEvent, 'bankId' | 'templateId' | 'eventType'>> & {
  eventType: EventType
  money?: { amount: string; currency: CurrencyCode } | null
}

/**
 * Builds the event; null (-> review, never recorded) when amount, currency or date is missing.
 * `defaultCurrency` is the template's documented currency for amounts written with a bare "$".
 */
export function money(raw: string | undefined, defaultCurrency?: CurrencyCode) {
  return raw ? parseMoney(raw, defaultCurrency) : null
}

export function event(ctx: Ctx, draft: Draft, confidence = 0.95): ExtractResult | null {
  const { money: m, ...rest } = draft
  if (!m || !rest.occurredOn) return null
  const clean = Object.fromEntries(
    Object.entries({ ...rest, amount: m.amount, currency: m.currency }).filter(([, v]) => v !== undefined && v !== ''),
  ) as Omit<BankEvent, 'bankId' | 'templateId'>
  if (clean.merchant) clean.merchant = clean.merchant.slice(0, 120)
  if (clean.counterpartyName) clean.counterpartyName = clean.counterpartyName.slice(0, 120)
  return { kind: 'event', event: clean, trace: ctx.trace, confidence }
}

export function ignored(ctx: Ctx, reason: string): ExtractResult {
  return { kind: 'ignored', reason, trace: ctx.trace }
}

/** The email goes to the inbox for the person, with a reason code (no movement to record). */
export function review(ctx: Ctx, reason: string): ExtractResult {
  return { kind: 'review', reason, trace: ctx.trace }
}

/**
 * A monthly statement arrived (doc 06; statements phase F, owner 2026-12-08): the inbox offers it,
 * and its PDF is read in the browser when the person opens it (with its password if it has one).
 */
export const statementReceived = (ctx: Ctx) => review(ctx, 'statement_received')
