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

// Not 'head': htmlparser2 does not close an unclosed <head> when <body> starts (no HTML5 tree
// building), so some bank emails end up with the whole body inside <head>. What head holds that
// is not visible (title, style, meta, script) is skipped by its own tag.
const SKIP_TAGS = new Set(['style', 'script', 'title', 'meta', 'noscript', 'link', 'base'])
const BLOCK_TAGS = new Set(['p', 'div', 'br', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'section', 'td', 'th'])

const styleOf = (el: Element) => (el.attribs?.style ?? '').toLowerCase().replace(/\s+/g, '')

/** Hides the element and everything inside it, whatever the children say. */
function isHidden(el: Element): boolean {
  if (SKIP_TAGS.has(el.name)) return true
  if (el.attribs?.hidden !== undefined || el.attribs?.['aria-hidden'] === 'true') return true
  return /display:none|visibility:hidden|max-height:0(px)?(;|$)|opacity:0(;|$)/.test(styleOf(el))
}

/**
 * font-size:0 is different: layouts put it on a wrapper to kill whitespace between inline
 * blocks, and every child sets its own size again. Like a browser, text is hidden only when
 * the nearest declared font-size is zero. true = zero, false = visible size, null = not set.
 */
function zeroFont(el: Element): boolean | null {
  const m = styleOf(el).match(/(?:^|;)font-size:([^;]+)/)
  return m ? /^0(px|pt|em|rem|%)?$/.test(m[1]) : null
}

function zeroFontAt(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parent as Element | null) {
    if (node.type === 'tag') {
      const z = zeroFont(node)
      if (z !== null) return z
    }
  }
  return false
}

function insideHidden(el: Element): boolean {
  for (let node: Element | null = el; node; node = node.parent as Element | null) {
    if (node.type === 'tag' && isHidden(node)) return true
  }
  return false
}

function visibleText(nodes: ChildNode[], out: string[], inZeroFont: boolean): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      if (!inZeroFont) out.push((node as { data: string }).data)
    } else if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
      const el = node as Element
      if (isHidden(el)) continue
      if (BLOCK_TAGS.has(el.name)) out.push('\n')
      visibleText(el.children, out, zeroFont(el) ?? inZeroFont)
      if (BLOCK_TAGS.has(el.name)) out.push('\n')
    }
  }
}

function textOf(el: Element): string {
  const out: string[] = []
  visibleText(el.children, out, zeroFontAt(el))
  return cleanText(out.join(' '))
}

export function htmlToDocument(html: string): EmailDocument {
  const dom = parseDocument(html, { decodeEntities: true })

  const raw: string[] = []
  visibleText(dom.children, raw, false)
  const lines = raw
    .join('')
    .split('\n')
    .map(cleanText)
    .filter(Boolean)

  const pairs: LabelValue[] = []
  // Table rows: innermost rows only (outer layout tables contain the inner ones), and only
  // visible ones: a row inside a hidden block must not leak into the data either.
  const rows = DomUtils.findAll((el) => el.name === 'tr' && !insideHidden(el), dom.children).filter(
    (tr) => DomUtils.findOne((c) => c.name === 'tr', tr.children) === null,
  )
  for (const tr of rows) {
    const cells = tr.children
      .filter((c): c is Element => c.type === 'tag' && (c.name === 'td' || c.name === 'th') && !isHidden(c))
      .map(textOf)
      .filter(Boolean)
    if (cells.length >= 2) pairs.push({ label: cells[0].replace(/[:：]\s*$/, ''), value: cells[1] })
  }
  // "Label: value" lines (plain-text emails and inline layouts). A label has letters and does
  // not end in a digit: "25/11/2026 2:05 PM" is a date, not the label "25/11/2026 2".
  for (const line of lines) {
    const m = line.match(/^([^:：]{2,40})[:：]\s*(.+)$/)
    const label = m?.[1].trim() ?? ''
    if (m && /\p{L}/u.test(label) && !/\d$/.test(label) && !/^https?$/i.test(label)) {
      pairs.push({ label, value: m[2].trim() })
    }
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
