/**
 * Turns real bank emails (.eml) into anonymised fixtures (doc 06 §5). Runs on the owner's
 * machine; the real emails never enter the repo and are never printed.
 *
 *   node --experimental-strip-types scripts/ingestion/anonymize-emails.ts <in-dir> <out-dir> [--name "Full Name"]...
 *
 * <in-dir>/<bank>/*.eml  ->  <out-dir>/<bank>/NN.eml + NN.review.txt, and <out-dir>/report.json.
 * Every output must be reviewed by a person before it is used: the rules are heuristics.
 * Only counts are printed.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import PostalMime from 'postal-mime'
import { parseDocument, DomUtils } from 'htmlparser2'
import type { ChildNode, Element } from 'domhandler'
import { createAnonymizer, FAKE_CLIENT, FAKE_EMAIL, type Anonymizer } from './anonymize.ts'
import { htmlToDocument, textToDocument } from '../../src/features/ingestion/core/document/normalize.ts'

const URL_ATTRS = new Set(['href', 'src', 'background', 'action', 'poster', 'srcset'])
const TEXT_ATTRS = new Set(['alt', 'title', 'aria-label', 'value', 'placeholder'])
const KEEP_ATTRS = new Set(['style', 'class', 'width', 'height', 'align', 'valign', 'bgcolor', 'color', 'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'dir', 'lang', 'face', 'size', 'role'])

/** "Beneficiario: JUAN PEREZ" in one text node. */
function scrubLine(a: Anonymizer, line: string): string {
  const m = line.match(/^(\s*)([^:：\n]{2,40})([:：]\s*)([\s\S]+)$/)
  return m ? `${m[1]}${a.text(m[2])}${m[3]}${a.labelValue(m[2], m[4])}` : a.text(line)
}

function cellText(el: Element): string {
  return DomUtils.textContent(el).replace(/\s+/g, ' ').trim()
}

export function scrubHtml(a: Anonymizer, html: string): string {
  const dom = parseDocument(html, { decodeEntities: true })

  // Label/value rows: the value cell of a person label is replaced as a whole.
  const personCells = new Set<Element>()
  for (const tr of DomUtils.findAll((el) => el.name === 'tr', dom.children)) {
    const cells = tr.children.filter((c): c is Element => c.type === 'tag' && (c.name === 'td' || c.name === 'th'))
    const filled = cells.filter((c) => cellText(c) !== '')
    if (filled.length >= 2 && a.labelValue(cellText(filled[0]), 'X Y') !== a.text('X Y')) personCells.add(filled[1])
  }

  // Document order: "por parte de " in one node, the name in the next (often in <b>).
  let personNext = false
  // A node that is only "Destino:" labels the next text, even in another row (Banreservas puts
  // the value in the <tr> below its title).
  let pendingLabel: string | null = null
  const walk = (nodes: ChildNode[], label: string | null) => {
    for (const node of [...nodes]) {
      if (node.type === 'comment') {
        DomUtils.removeElement(node)
      } else if (node.type === 'text') {
        const t = node as unknown as { data: string }
        const original = t.data
        if (!original.trim()) continue
        if (personNext) t.data = a.leadingPerson(original)
        else if (label !== null) t.data = a.labelValue(label, original)
        else if (pendingLabel !== null) t.data = a.labelValue(pendingLabel, original)
        else t.data = scrubLine(a, original)
        personNext = a.endsBeforePerson(original)
        pendingLabel = original.match(/^\s*([^:：\n]{2,40})[:：]\s*$/)?.[1] ?? null
      } else if (node.type === 'tag' || node.type === 'script' || node.type === 'style') {
        const el = node as Element
        if (el.name === 'script') {
          DomUtils.removeElement(el)
          continue
        }
        for (const name of Object.keys(el.attribs)) {
          const lower = name.toLowerCase()
          if (URL_ATTRS.has(lower)) el.attribs[name] = a.url(el.attribs[name])
          else if (TEXT_ATTRS.has(lower)) el.attribs[name] = a.text(el.attribs[name])
          else if (!KEEP_ATTRS.has(lower)) delete el.attribs[name]
        }
        let nextLabel = label
        if (personCells.has(el)) {
          // Collapse the cell to a single fictitious value.
          const value = cellText(el)
          const row = el.parent as Element
          const labelCell = row.children.find((c): c is Element => c.type === 'tag' && cellText(c as Element) !== '' && c !== el)
          nextLabel = labelCell ? cellText(labelCell) : 'nombre'
          el.children = [{ type: 'text', data: a.labelValue(nextLabel, value) } as unknown as ChildNode]
          // The name a cue announced ("Realizado por") was this cell: nothing pending after it.
          personNext = false
          continue
        }
        walk(el.children, nextLabel)
      }
    }
  }
  walk(dom.children, null)
  return DomUtils.getOuterHTML(dom.children)
}

function base64Lines(text: string): string {
  return (Buffer.from(text, 'utf8').toString('base64').match(/.{1,76}/g) ?? []).join('\r\n')
}

function buildEml(h: { from: string; subject: string; date: string }, text: string | null, html: string | null): string {
  const boundary = `ybank-anon-${randomBytes(6).toString('hex')}`
  const parts: string[] = []
  if (text) parts.push(`--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(text)}`)
  if (html) parts.push(`--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(html)}`)
  return [
    `From: ${h.from}`,
    `To: ${FAKE_CLIENT} <${FAKE_EMAIL}>`,
    `Subject: =?UTF-8?B?${Buffer.from(h.subject, 'utf8').toString('base64')}?=`,
    h.date ? `Date: ${h.date}` : null,
    `Message-ID: <anon-${randomBytes(8).toString('hex')}@example.com>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    ...parts,
    `--${boundary}--`,
    '',
  ]
    .filter((l): l is string => l !== null)
    .join('\r\n')
}

async function main() {
  const [inDir, outDir, ...rest] = process.argv.slice(2)
  if (!inDir || !outDir) {
    console.error('usage: anonymize-emails.ts <in-dir> <out-dir> [--name "Full Name"]...')
    process.exit(2)
  }
  const extraNames: string[] = []
  for (let i = 0; i < rest.length; i++) if (rest[i] === '--name' && rest[i + 1]) extraNames.push(rest[++i])

  // One anonymiser per run: the same account gets the same fictitious number in every email.
  const parsedAll: Array<{ bank: string; file: string; email: Awaited<ReturnType<typeof PostalMime.parse>> }> = []
  for (const bank of readdirSync(inDir).filter((d) => statSync(join(inDir, d)).isDirectory()).sort()) {
    for (const file of readdirSync(join(inDir, bank)).filter((f) => f.toLowerCase().endsWith('.eml')).sort()) {
      parsedAll.push({ bank, file, email: await PostalMime.parse(readFileSync(join(inDir, bank, file))) })
    }
  }
  const names = [...extraNames, ...parsedAll.flatMap(({ email }) => (email.to ?? []).map((t) => t.name ?? '').filter(Boolean))]
  const senderDomains = [...new Set(parsedAll.map(({ email }) => email.from?.address?.split('@')[1]?.toLowerCase()).filter((d): d is string => !!d))]
  const a = createAnonymizer({ names, keepEmailDomains: senderDomains })

  const report: Array<{ bank: string; out: string; hasHtml: boolean; hasText: boolean; attachmentsDropped: number }> = []
  const counters = new Map<string, number>()
  for (const { bank, email } of parsedAll) {
    const n = (counters.get(bank) ?? 0) + 1
    counters.set(bank, n)
    const name = String(n).padStart(2, '0')
    const html = email.html ? scrubHtml(a, email.html) : null
    const text = email.text ? email.text.split(/\r?\n/).map((l) => scrubLine(a, l)).join('\n') : null
    const subject = a.text(email.subject ?? '')
    const fromName = email.from?.name ? a.text(email.from.name) : ''
    const from = `${fromName ? `"${fromName.replace(/"/g, '')}" ` : ''}<${email.from?.address ?? 'unknown@example.com'}>`
    const date = email.headers.find((h) => h.key === 'date')?.value ?? ''

    mkdirSync(join(outDir, bank), { recursive: true })
    writeFileSync(join(outDir, bank, `${name}.eml`), buildEml({ from, subject, date }, text, html))

    const doc = html ? htmlToDocument(html) : text ? textToDocument(text) : { lines: [], pairs: [] }
    writeFileSync(
      join(outDir, bank, `${name}.review.txt`),
      [
        `REVISA QUE NO QUEDE NINGÚN DATO REAL (nombres, cuentas, montos, referencias).`,
        `From: ${from}`,
        `Subject: ${subject}`,
        `Date: ${date}`,
        `Adjuntos descartados: ${email.attachments.length}`,
        '',
        '--- Texto visible ---',
        ...doc.lines,
        '',
        '--- Pares etiqueta: valor ---',
        ...doc.pairs.map((p) => `${p.label}: ${p.value}`),
        '',
      ].join('\n'),
    )
    report.push({ bank, out: `${bank}/${name}.eml`, hasHtml: !!html, hasText: !!text, attachmentsDropped: email.attachments.length })
  }
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2))

  const perBank = [...counters].map(([b, c]) => `${b}=${c}`).join(' ')
  const dropped = report.reduce((s, r) => s + r.attachmentsDropped, 0)
  console.log(`anonymised ${report.length} emails (${perBank}); attachments dropped: ${dropped}; holder names detected: ${names.length}`)
}

// Runs only as a script (the tests import scrubHtml).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // Message only: a stack could print email content.
    console.error('anonymize failed:', error instanceof Error ? error.message : 'unknown error')
    process.exit(1)
  })
}
