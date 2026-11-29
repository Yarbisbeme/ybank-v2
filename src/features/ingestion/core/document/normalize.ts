import { parseDocument, DomUtils } from 'htmlparser2'
import type { ChildNode, Element } from 'domhandler'

/**
 * Stage 2 (doc 06 §4): HTML -> STRUCTURE, not flat text. Bank emails lay out their data as
 * label/value table rows ("Monto | RD$ 1,250.00"); that layout is the most stable part of a
 * template, and flattening everything (what the n8n parser did) destroys it.
 *
 * Output:
 *  - lines: the visible text, one block per line, normalised;
 *  - pairs: label/value pairs from table rows (first non-empty cell = label, next = value) and
 *    from "Label: value" lines.
 * Hidden content (display:none, visibility:hidden, zero font size, <head>/<style>/<script>) is
 * dropped: banks hide preheaders and tracking text that would otherwise leak into the data.
 */

export interface LabelValue {
  label: string
  value: string
}

export interface EmailDocument {
  lines: string[]
  pairs: LabelValue[]
}

/** NFKC, non-breaking and zero-width spaces, collapsed whitespace. */
export function cleanText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[​-‍﻿]/g, '')
    .replace(/[ \s]+/g, ' ')
    .trim()
}

/** Label key for lookups: lowercase, no accents, no trailing colon. */
export function labelKey(label: string): string {
  return cleanText(label)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[:：]\s*$/, '')
    .trim()
}

const SKIP_TAGS = new Set(['head', 'style', 'script', 'title', 'meta', 'noscript'])
const BLOCK_TAGS = new Set(['p', 'div', 'br', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'section', 'td', 'th'])

function isHidden(el: Element): boolean {
  if (SKIP_TAGS.has(el.name)) return true
  if (el.attribs?.hidden !== undefined || el.attribs?.['aria-hidden'] === 'true') return true
  const style = (el.attribs?.style ?? '').toLowerCase().replace(/\s+/g, '')
  return /display:none|visibility:hidden|font-size:0(px|pt|em|%)?(;|$)|max-height:0(px)?(;|$)|opacity:0(;|$)/.test(style)
}

function visibleText(nodes: ChildNode[], out: string[]): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      out.push((node as { data: string }).data)
    } else if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const el = node as Element
      if (isHidden(el)) continue
      if (BLOCK_TAGS.has(el.name)) out.push('\n')
      visibleText(el.children, out)
      if (BLOCK_TAGS.has(el.name)) out.push('\n')
    }
  }
}

function textOf(el: Element): string {
  const out: string[] = []
  visibleText(el.children, out)
  return cleanText(out.join(' '))
}

export function htmlToDocument(html: string): EmailDocument {
  const dom = parseDocument(html, { decodeEntities: true })

  const raw: string[] = []
  visibleText(dom.children, raw)
  const lines = raw
    .join('')
    .split('\n')
    .map(cleanText)
    .filter(Boolean)

  const pairs: LabelValue[] = []
  // Table rows: innermost rows only (outer layout tables contain the inner ones).
  const rows = DomUtils.findAll((el) => el.name === 'tr' && !isHidden(el), dom.children).filter(
    (tr) => DomUtils.findOne((c) => c.name === 'tr', tr.children) === null,
  )
  for (const tr of rows) {
    const cells = tr.children
      .filter((c): c is Element => c.type === 'tag' && (c.name === 'td' || c.name === 'th') && !isHidden(c))
      .map(textOf)
      .filter(Boolean)
    if (cells.length >= 2) pairs.push({ label: cells[0].replace(/[:：]\s*$/, ''), value: cells[1] })
  }
  // "Label: value" lines (plain-text emails and inline layouts).
  for (const line of lines) {
    const m = line.match(/^([^:：]{2,40})[:：]\s*(.+)$/)
    if (m && !/^https?$/i.test(m[1].trim())) pairs.push({ label: m[1].trim(), value: m[2].trim() })
  }

  return { lines, pairs }
}

/** Plain-text emails: the same shape, built from the text part. */
export function textToDocument(text: string): EmailDocument {
  return htmlToDocument(
    `<div>${text
      .split(/\r?\n/)
      .map((l) => l.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] as string))
      .join('<br>')}</div>`,
  )
}

/** First value whose label matches one of the given labels (accent- and case-insensitive). */
export function findValue(doc: EmailDocument, labels: string[]): LabelValue | undefined {
  const wanted = labels.map(labelKey)
  return doc.pairs.find((p) => wanted.includes(labelKey(p.label)))
}
