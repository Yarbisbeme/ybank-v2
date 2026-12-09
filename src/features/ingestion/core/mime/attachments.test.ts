import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { statementPdf } from './attachments'

const FIXTURES = join(process.cwd(), 'src/features/ingestion/core/banks/__fixtures__')
const head = (b: Uint8Array) => new TextDecoder().decode(b.slice(0, 5))

function rawWith(part: string): string {
  return [
    'From: <estados@demo.test>', 'Subject: Estado de cuenta', 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Adjunto.', '--b', part, '--b--', '',
  ].join('\r\n')
}
const b64 = (s: string) => Buffer.from(s).toString('base64')

describe('statementPdf', () => {
  it('finds the PDF a statement email carries', async () => {
    const pdf = await statementPdf(readFileSync(join(FIXTURES, 'lafise/07.eml')))
    expect(pdf?.filename).toBe('estado.pdf')
    expect(head(pdf!.bytes)).toBe('%PDF-')
  })

  it('finds it when the bank labels it as octet-stream (BHD), by its name or its header', async () => {
    const byName = await statementPdf(rawWith(
      `Content-Type: application/octet-stream; name="EstadoCuenta.pdf"\r\nContent-Disposition: attachment; filename="EstadoCuenta.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('%PDF-1.7 demo')}`))
    expect(byName?.filename).toBe('EstadoCuenta.pdf')
    const byHeader = await statementPdf(rawWith(
      `Content-Type: application/octet-stream\r\nContent-Disposition: attachment; filename="archivo"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('%PDF-1.7 demo')}`))
    expect(head(byHeader!.bytes)).toBe('%PDF-')
  })

  it('no PDF: null (an image or nothing attached)', async () => {
    expect(await statementPdf(rawWith(`Content-Type: image/png; name="logo.png"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('PNG')}`))).toBeNull()
    expect(await statementPdf(readFileSync(join(FIXTURES, 'bhd/02.eml')))).toBeNull()
  })
})
