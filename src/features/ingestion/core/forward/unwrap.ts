import { parseDocument, DomUtils } from 'htmlparser2'
import type { Element } from 'domhandler'
import type { DecodedEmail } from '../mime/decode.ts'
import { parseDate, parseTime } from '../values/dates.ts'

/**
 * A bank email the user forwarded by hand (doc 06 §B: Gmail's mobile app cannot set up automatic
 * forwarding, but it can forward one email). The forward arrives from the user's own address, with
 * the bank's headers written inside the body:
 *
 *   ---------- Forwarded message ---------        (or "Mensaje reenviado")
 *   From: Banco <alertas@banco.com>               (or "De:")
 *   Date: Sun, Nov 29, 2026 at 5:28 PM            (or "dom, 29 nov 2026 a las 17:28")
 *   Subject: …                                    (or "Asunto:")
 *   To: <persona@gmail.com>                       (or "Para:")
 *
 * Outlook (desktop and web) writes no marker line: a rule of underscores in the plain text, an <hr>
 * and div#divRplyFwdMsg in the HTML, then "De: / Enviado: / Para: / Asunto:" ("From: / Sent: …").
 *
 * unwrapForward() returns the original email (sender, subject, date and body without that block)
 * so the bank adapters read it as if it had come straight from the bank. Nothing here proves the
 * bank wrote it: anyone can type that block. parse.ts therefore never records a forward on its own.
 */

const MARKER = /^\s*(?:-{2,}\s*(?:forwarded message|mensaje reenviado|original message|mensaje original)\s*-{2,}|begin forwarded message:|inicio del mensaje reenviado:|_{10,})\s*$/i
// The same marker at the start of an element's text (Gmail's block breaks lines with <br> only).
const MARKER_START = /^\s*(?:-{2,}\s*(?:forwarded message|mensaje reenviado|original message|mensaje original)\s*-{2,}|begin forwarded message:|inicio del mensaje reenviado:)/i
const HEADER = /^\s*(from|de|date|fecha|sent|enviado|subject|asunto|to|para|cc)\s*:\s*(.*)$/i
const ADDRESS = /<?([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)>?/

const EN_MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

export interface ForwardHeaders {
  fromAddress: string
  subject?: string
  /** ISO instant; the forwarding client writes the date in the user's time (RD, UTC-4). */
  sentAt?: string
  /** Index of the first body line after the header block, in the text the headers came from. */
  bodyStart: number
}

/** "Sun, Nov 29, 2026 at 5:28 PM", "dom, 29 nov 2026 a las 17:28", "29 de noviembre de 2026, 5:28 p. m.". */
export function forwardDate(raw: string): string | undefined {
  const t = raw.normalize('NFKC').replace(/\b([ap])\.?\s?m\.?(?=\s|$)/gi, '$1m')
  let day = parseDate(t, 'D MMM YYYY')
  if (!day) {
    const en = t.match(/\b([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/)
    const month = en ? EN_MONTHS[en[1].toLowerCase()] : undefined
    if (en && month) day = `${en[3]}-${String(month).padStart(2, '0')}-${en[2].padStart(2, '0')}`
  }
  if (!day) return undefined
  const time = parseTime(t) ?? '12:00'
  const local = new Date(`${day}T${time}:00Z`)
  if (Number.isNaN(local.getTime())) return undefined
  return new Date(local.getTime() + 4 * 3600 * 1000).toISOString()
}

/** The last forwarded block of plain-text lines (the innermost forward), or null. */
export function readForwardHeaders(lines: string[]): ForwardHeaders | null {
  let marker = -1
  lines.forEach((line, i) => {
    if (MARKER.test(line)) marker = i
  })
  if (marker < 0) return null

  const found: Record<string, string> = {}
  let i = marker + 1
  for (; i < lines.length && i <= marker + 10; i++) {
    const line = lines[i]
    if (!line.trim()) {
      if (Object.keys(found).length > 0) break
      continue
    }
    const m = line.match(HEADER)
    if (!m) break
    const key = { de: 'from', fecha: 'date', sent: 'date', enviado: 'date', asunto: 'subject', para: 'to' }[m[1].toLowerCase()] ?? m[1].toLowerCase()
    found[key] ??= m[2].trim()
  }
  const fromAddress = found.from?.match(ADDRESS)?.[1]?.toLowerCase()
  if (!fromAddress) return null
  return {
    fromAddress,
    ...(found.subject ? { subject: found.subject } : {}),
    ...(found.date && forwardDate(found.date) ? { sentAt: forwardDate(found.date) } : {}),
    bodyStart: i,
  }
}

/** Gmail (web and app) keeps the header block in div.gmail_attr and the original HTML after it. */
function gmailInnerHtml(html: string): string | null {
  const dom = parseDocument(html)
  const attrs = DomUtils.findAll(
    (el: Element) => (el.attribs?.class ?? '').split(/\s+/).includes('gmail_attr') && MARKER_START.test(DomUtils.textContent(el)),
    dom.children,
  )
  const attr = attrs.at(-1)
  if (!attr) return null
  const quote = attr.parent as Element | null
  DomUtils.removeElement(attr)
  return DomUtils.getOuterHTML(quote ? quote.children : dom.children, { encodeEntities: 'utf8' })
}

/**
 * Outlook's HTML forward: the header block in div#divRplyFwdMsg (after an <hr>), the original email
 * in what follows it. Returns the header lines (with a marker line first, so readForwardHeaders
 * reads them like any other block) and the original HTML, or null when it is not one.
 */
function outlookParts(html: string): { headerLines: string[]; innerHtml: string | null } | null {
  const dom = parseDocument(html)
  const block = DomUtils.findOne((el: Element) => el.attribs?.id === 'divRplyFwdMsg', dom.children)
  if (!block) return null
  const headerLines = ['__________', ...htmlLines(DomUtils.getOuterHTML(block, { encodeEntities: 'utf8' }))]
  const siblings = block.parent ? (block.parent as Element).children : dom.children
  const after = siblings.slice(siblings.indexOf(block) + 1)
  const innerHtml = after.length ? DomUtils.getOuterHTML(after, { encodeEntities: 'utf8' }).trim() || null : null
  return { headerLines, innerHtml }
}

const htmlLines = (html: string) =>
  DomUtils.textContent(parseDocument(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n'))).split('\n')

/** The original email inside a hand-made forward, or null when it is not one. */
export function unwrapForward(email: DecodedEmail): DecodedEmail | null {
  const textLines = (email.text ?? '').split(/\r?\n/)
  const fromText = readForwardHeaders(textLines)
  const outlook = email.html ? outlookParts(email.html) : null
  const headers = fromText
    ?? (email.html ? readForwardHeaders(htmlLines(email.html)) : null)
    ?? (outlook ? readForwardHeaders(outlook.headerLines) : null)
  if (!headers) return null

  const innerHtml = email.html ? (gmailInnerHtml(email.html) ?? outlook?.innerHtml ?? null) : null
  // Without a known HTML layout, the plain text after the header block is the original body.
  const innerText = fromText ? textLines.slice(fromText.bodyStart).join('\n').trim() : null
  if (!innerHtml && !innerText) return null

  return {
    messageId: email.messageId,
    fromAddress: headers.fromAddress,
    fromDomain: headers.fromAddress.split('@')[1] ?? null,
    subject: headers.subject ?? email.subject.replace(FORWARD_SUBJECT, ''),
    sentAt: headers.sentAt ?? email.sentAt,
    html: innerHtml,
    text: innerText,
  }
}

const FORWARD_SUBJECT = /^\s*(?:(?:fwd?|rv|reenviado|tr)\s*:\s*)+/i

/**
 * Gmail's mobile app forwards without the header block: only "Fwd:" in the subject and the
 * original body inside div.gmail_quote. Neither the bank's address nor the original date survive
 * (References points at the bank's mail provider, not the bank), so the caller has to recognise the
 * bank from the body itself and the date is the forward's. Returns the body with the subject
 * cleaned, or null when the subject does not say it is a forward.
 */
export function headerlessForward(email: DecodedEmail): DecodedEmail | null {
  if (!FORWARD_SUBJECT.test(email.subject)) return null
  let html = email.html
  if (html) {
    const dom = parseDocument(html)
    const quote = DomUtils.findOne((el: Element) => (el.attribs?.class ?? '').split(/\s+/).includes('gmail_quote'), dom.children)
    if (quote) html = DomUtils.getOuterHTML(quote.children, { encodeEntities: 'utf8' })
  }
  return { ...email, subject: email.subject.replace(FORWARD_SUBJECT, ''), html, text: email.text }
}
