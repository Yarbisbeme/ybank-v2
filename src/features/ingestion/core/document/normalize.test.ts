import { describe, expect, it } from 'vitest'
import { findValue, htmlToDocument, labelKey, textToDocument } from './normalize'

// Synthetic HTML shaped like bank emails: layout tables around label/value tables, a hidden
// preheader, entities and inline styles.
const HTML = `
<html><head><title>x</title><style>.a{color:red}</style></head><body>
  <div style="display:none;max-height:0">Texto oculto del preheader RD$ 99,999.00</div>
  <table><tr><td>
    <table>
      <tr><td><b>Transacción aprobada</b></td></tr>
      <tr><td>Monto:</td><td>RD$&nbsp;1,250.00</td></tr>
      <tr><th>Fecha</th><td>25/11/2026 2:05 PM</td></tr>
      <tr><td>Tarjeta</td><td>**** 1234</td></tr>
      <tr><td style="font-size:0">Fantasma</td><td style="font-size:0">0000</td></tr>
    </table>
  </td></tr></table>
  <p>Comercio: SUPERMERCADO&nbsp;DEMO</p>
  <script>var x = "RD$ 5.00"</script>
</body></html>`

describe('htmlToDocument', () => {
  const doc = htmlToDocument(HTML)

  it('keeps table rows as label/value pairs (innermost rows only)', () => {
    expect(doc.pairs).toEqual(
      expect.arrayContaining([
        { label: 'Monto', value: 'RD$ 1,250.00' },
        { label: 'Fecha', value: '25/11/2026 2:05 PM' },
        { label: 'Tarjeta', value: '**** 1234' },
      ]),
    )
  })

  it('reads "Label: value" lines too', () => {
    expect(findValue(doc, ['comercio'])?.value).toBe('SUPERMERCADO DEMO')
  })

  it('drops hidden content, styles and scripts', () => {
    const all = doc.lines.join(' | ')
    expect(all).not.toContain('99,999')
    expect(all).not.toContain('Fantasma')
    expect(all).not.toContain('color:red')
    expect(all).not.toContain('5.00')
    expect(all).toContain('Transacción aprobada')
  })

  it('finds values by label ignoring case, accents and the colon', () => {
    expect(labelKey('Número de Tarjeta:')).toBe('numero de tarjeta')
    expect(findValue(doc, ['MONTO'])?.value).toBe('RD$ 1,250.00')
    expect(findValue(doc, ['no existe'])).toBeUndefined()
  })
})

describe('htmlToDocument regressions found on real bank layouts', () => {
  it('reads a body that ended up inside an unclosed <head>', () => {
    const doc = htmlToDocument('<html><head><meta charset="utf-8"><style>p{}</style><body><p>Usaste tu tarjeta</p><table><tr><td>Monto</td><td>RD$ 10.00</td></tr></table></body></html>')
    expect(doc.lines).toContain('Usaste tu tarjeta')
    expect(findValue(doc, ['monto'])?.value).toBe('RD$ 10.00')
  })

  it('reads text under a font-size:0 wrapper whose children set their own size', () => {
    const doc = htmlToDocument('<table><tr><td style="font-size:0;"><table><tr><td style="font-size:14px">Monto</td><td style="font-size:14px">RD$ 10.00</td></tr></table><span>oculto</span></td></tr></table>')
    expect(findValue(doc, ['monto'])?.value).toBe('RD$ 10.00')
    expect(doc.lines).toContain('Monto')
    expect(doc.lines.join(' ')).not.toContain('oculto')
  })

  it('takes no pairs from rows inside a hidden block', () => {
    const doc = htmlToDocument('<div style="display:none"><table><tr><td>Monto</td><td>RD$ 99.00</td></tr></table></div><table><tr><td>Monto</td><td>RD$ 10.00</td></tr></table>')
    expect(doc.pairs.filter((p) => p.label === 'Monto')).toEqual([{ label: 'Monto', value: 'RD$ 10.00' }])
  })

  it('does not read a time as a label', () => {
    const doc = htmlToDocument('<p>13/11/2026 02:49 PM</p><p>Hora: 10:37</p>')
    expect(doc.pairs).toEqual([{ label: 'Hora', value: '10:37' }])
  })
})

describe('textToDocument', () => {
  it('builds the same structure from plain-text emails', () => {
    const doc = textToDocument('Consumo aprobado\nMonto: US$ 20.00\nComercio: TIENDA <DEMO>')
    expect(findValue(doc, ['monto'])?.value).toBe('US$ 20.00')
    expect(findValue(doc, ['comercio'])?.value).toBe('TIENDA <DEMO>')
  })
})
