import { decodeEmail, type DecodedEmail } from './mime/decode.ts'
import { htmlToDocument, textToDocument, type EmailDocument } from './document/normalize.ts'
import { bankEventSchema, type ParseResult } from './schema.ts'
import type { BankAdapter } from './banks/adapter.ts'
import { headerlessForward, unwrapForward } from './forward/unwrap.ts'

/**
 * Orchestrates the stages of doc 06 §4: decode -> normalise -> identify bank and template ->
 * bank adapter -> validate -> confidence. Pure and deterministic: same email + same version
 * = same result, so any email can be reprocessed when an adapter improves.
 */

/** Bumped whenever extraction rules change; stored with every ingested movement. */
export const PARSER_VERSION = 'core-0.7.0'

/** Below this, the movement goes to the review queue instead of being recorded (doc 06 §5). */
export const AUTO_RECORD_CONFIDENCE = 0.9

export function buildDocument(email: DecodedEmail): EmailDocument {
  if (email.html) return htmlToDocument(email.html)
  if (email.text) return textToDocument(email.text)
  return { lines: [], pairs: [] }
}

/**
 * A bank email forwarded by hand (forward/unwrap.ts) is read like the original, but goes to review
 * with its fields filled in: its bank headers are typed text that anyone could write.
 */
function fromForward(inner: DecodedEmail, adapters: readonly BankAdapter[], rule = 'forward:headers'): ParseResult {
  const result = parseDecoded(inner, adapters, false)
  const trace = [{ field: 'forwardedFrom', rule, value: inner.fromAddress ?? '' }, ...result.trace]
  if (result.status !== 'parsed') return { ...result, trace }
  return { ...result, status: 'needs_review', reason: 'forwarded_email', trace }
}

/**
 * The bank of a forward without headers (Gmail's mobile app): the one adapter that the body names
 * (a link to its domain, or its name as a word: "LAFISE", "Qik", many links are trackers) and that
 * recognises one of its templates there. Two candidates or none -> unknown, never a guess.
 */
function bankOfBareForward(bare: DecodedEmail, adapters: readonly BankAdapter[]): DecodedEmail | null {
  const body = `${bare.html ?? ''}\n${bare.text ?? ''}`.toLowerCase()
  const words = `${bare.subject}\n${buildDocument(bare).lines.join('\n')}`.toLowerCase()
  const doc = buildDocument(bare)
  const matches = adapters
    .filter((a) => a.bankId !== 'gmail')
    .filter((a) => a.senderDomains.some((d) => body.includes(d)) || new RegExp(`\\b${a.bankId}\\b`).test(words))
    .filter((a) => a.identify({ ...bare, fromDomain: a.senderDomains[0] }, doc))
  if (matches.length !== 1) return null
  const domain = matches[0].senderDomains[0]
  return { ...bare, fromAddress: `@${domain}`, fromDomain: domain }
}

export function parseDecoded(email: DecodedEmail, adapters: readonly BankAdapter[], unwrap = true): ParseResult {
  const base = { parserVersion: PARSER_VERSION, trace: [] as ParseResult['trace'] }
  const doc = buildDocument(email)

  const domain = email.fromDomain ?? ''
  const adapter = adapters.find((a) => a.senderDomains.some((d) => domain === d || domain.endsWith(`.${d}`)))
  if (email.oversized) {
    // Only its headers arrived: nothing to read, but the person must know it came. Never ignored by
    // its subject: it may be the one email that mattered.
    return { ...base, status: 'needs_review', confidence: 0, reason: 'email_too_large', ...(adapter ? { bankId: adapter.bankId } : {}) }
  }
  if (!adapter) {
    // Only an unknown sender is looked into: a bank's own email is never read as a forward.
    const inner = unwrap ? unwrapForward(email) : null
    if (inner) return fromForward(inner, adapters)
    const bare = unwrap ? headerlessForward(email) : null
    const recognised = bare ? bankOfBareForward(bare, adapters) : null
    if (recognised) return fromForward(recognised, adapters, 'forward:body')
    return { ...base, status: 'unknown_template', confidence: 0, reason: `unknown sender ${domain || '(none)'}` }
  }

  const template = adapter.identify(email, doc)
  if (!template) {
    // A known bank with an unknown template: likely a template change; it must surface (doc 06 §5).
    return { ...base, status: 'unknown_template', confidence: 0, bankId: adapter.bankId, reason: 'no template matched' }
  }

  const ids = { bankId: adapter.bankId, templateId: template.templateId }
  const result = adapter.extract(template.templateId, email, doc)
  if (!result) {
    return { ...base, ...ids, status: 'needs_review', confidence: 0, reason: 'template matched but extraction failed' }
  }
  if (result.kind === 'review') {
    return { ...base, ...ids, status: 'needs_review', confidence: 1, reason: result.reason, trace: result.trace }
  }
  if (result.kind === 'ignored') {
    return {
      ...base,
      ...ids,
      status: 'ignored',
      confidence: 1,
      reason: result.reason,
      trace: result.trace,
      ...(result.actionUrl ? { actionUrl: result.actionUrl } : {}),
    }
  }

  const parsed = bankEventSchema.safeParse({ ...result.event, ...ids })
  if (!parsed.success) {
    return {
      ...base,
      ...ids,
      status: 'needs_review',
      confidence: 0,
      reason: `invalid event: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      trace: result.trace,
    }
  }
  const confidence = Math.max(0, Math.min(1, result.confidence))
  return {
    ...base,
    ...ids,
    status: confidence >= AUTO_RECORD_CONFIDENCE ? 'parsed' : 'needs_review',
    event: parsed.data,
    confidence,
    trace: result.trace,
  }
}

/** Longest text kept for "Ver correo" (the DB caps it too). */
export const BODY_TEXT_MAX = 20000

/**
 * The email's visible text, one block per line: what the person reads in "Ver correo". Plain text
 * built by the normaliser (no HTML, so no trackers or links to follow).
 */
export function visibleText(email: DecodedEmail): string {
  return buildDocument(email).lines.join('\n').slice(0, BODY_TEXT_MAX)
}

/** Full pipeline from the raw .eml. */
export async function parseEmail(raw: string | ArrayBuffer | Uint8Array, adapters: readonly BankAdapter[]) {
  const email = await decodeEmail(raw)
  const result = parseDecoded(email, adapters)
  // A security notice can carry a password: its text is never kept (doc 06).
  if (result.reason !== 'security_notice') {
    const text = visibleText(email)
    if (text) result.bodyText = text
  }
  return { email, result }
}
