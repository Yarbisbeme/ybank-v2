import { describe, expect, it } from 'vitest'
import { createAnonymizer, FAKE_PERSON } from './anonymize'
import { scrubHtml } from './anonymize-emails'
import { htmlToDocument } from '../../src/features/ingestion/core/document/normalize'

// Layouts reproduced from real bank emails, with fictitious values.
const anon = () => createAnonymizer({ names: [], keepEmailDomains: [], random: () => 0.37 })

describe('scrubHtml', () => {
  it('replaces a name split from its cue ("por parte de <b>Name</b>")', () => {
    const out = scrubHtml(anon(), '<p>Has recibido RD$ 500.00 por parte de <b>Pedro J Gómez Ruiz</b> en tu Cuenta en pesos *1234.</p>')
    expect(out).not.toMatch(/Pedro|Gómez|Ruiz/)
    expect(htmlToDocument(out).lines[0]).toMatch(new RegExp(`por parte de ${FAKE_PERSON} en tu Cuenta en pesos \\*\\d{4}\\.$`))
  })

  it('keeps the next label after a person row (regression: "Monto" became a name)', () => {
    const html = `<table>
      <tr><td>Realizado por</td><td><b>Pedro J Gómez Ruiz</b></td></tr>
      <tr><td>Monto</td><td><b>RD$ 500.00</b></td></tr>
      <tr><td>Método de envío</td><td>Toke</td></tr>
    </table>`
    const doc = htmlToDocument(scrubHtml(anon(), html))
    expect(doc.pairs.map((p) => p.label)).toEqual(['Realizado por', 'Monto', 'Método de envío'])
    expect(doc.pairs[0].value).toBe(FAKE_PERSON)
    expect(doc.pairs[1].value).toMatch(/^RD\$ \d{3}\.\d{2}$/)
    expect(doc.lines.join(' ')).not.toMatch(/Pedro|Gómez/)
  })
})
