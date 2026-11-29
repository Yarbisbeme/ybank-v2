import { describe, expect, it } from 'vitest'
import { decodeEmail } from './decode'

// Synthetic email (AGENTS.md §8: never real bank emails in the repo).
const RAW = [
  'From: "Banco Demo" <alertas@demo-bank.test>',
  'To: usuario@example.test',
  'Subject: =?ISO-8859-1?Q?Notificaci=F3n_de_consumo?=',
  'Date: Wed, 25 Nov 2026 14:05:00 -0400',
  'Message-ID: <abc-123@demo-bank.test>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative; boundary="b1"',
  '',
  '--b1',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('Monto: RD$ 1,250.00\nComercio: Supermercado Demo').toString('base64'),
  '--b1',
  'Content-Type: text/html; charset=ISO-8859-1',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  '<p>Transacci=F3n aprobada</p><table><tr><td>Monto</td><td>RD$ 1,250.00</td></tr></table>',
  '--b1--',
  '',
].join('\r\n')

describe('decodeEmail', () => {
  it('decodes headers, charsets and transfer encodings', async () => {
    const email = await decodeEmail(RAW)
    expect(email.messageId).toBe('abc-123@demo-bank.test')
    expect(email.fromAddress).toBe('alertas@demo-bank.test')
    expect(email.fromDomain).toBe('demo-bank.test')
    expect(email.subject).toBe('Notificación de consumo')
    expect(email.sentAt).toBe('2026-11-25T18:05:00.000Z')
    expect(email.html).toContain('Transacción aprobada')
    expect(email.text).toContain('Comercio: Supermercado Demo')
  })

  it('tolerates a minimal email without the optional headers', async () => {
    const email = await decodeEmail('Subject: hola\r\n\r\nsolo texto')
    expect(email.messageId).toBeNull()
    expect(email.fromAddress).toBeNull()
    expect(email.text?.trim()).toBe('solo texto')
  })
})
