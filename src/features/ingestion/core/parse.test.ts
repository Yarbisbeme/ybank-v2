import { describe, expect, it } from 'vitest'
import { parseDecoded, parseEmail, AUTO_RECORD_CONFIDENCE } from './parse'
import { ADAPTERS } from './banks/index'
import { findValue } from './document/normalize'
import { parseMoney } from './values/money'
import { parseDate, parseTime } from './values/dates'
import type { BankAdapter } from './banks/adapter'
import type { DecodedEmail } from './mime/decode'

// A fictitious bank adapter, only to exercise the orchestrator. Real adapters come with the
// anonymised corpus (doc 06 §5, §7).
const demoBank: BankAdapter = {
  bankId: 'demo-bank',
  senderDomains: ['demo-bank.test'],
  identify(email) {
    if (/consumo/i.test(email.subject)) return { templateId: 'purchase-v1' }
    if (/código de verificación/i.test(email.subject)) return { templateId: 'otp-v1' }
    return null
  },
  extract(templateId, _email, doc) {
    if (templateId === 'otp-v1') return { kind: 'ignored', reason: 'otp', trace: [] }
    const amount = findValue(doc, ['monto'])
    const date = findValue(doc, ['fecha'])
    const money = amount && parseMoney(amount.value)
    const day = date && parseDate(date.value, 'DD/MM/YYYY')
    if (!money || !day) return null
    const merchant = findValue(doc, ['comercio'])?.value
    return {
      kind: 'event',
      event: {
        eventType: 'purchase',
        amount: money.amount,
        currency: money.currency,
        occurredOn: day,
        occurredAt: date ? (parseTime(date.value) ?? undefined) : undefined,
        merchant,
      },
      trace: [{ field: 'amount', rule: 'label:monto', value: amount.value }],
      confidence: merchant ? 0.95 : 0.6,
    }
  },
}

const email = (over: Partial<DecodedEmail>): DecodedEmail => ({
  messageId: 'm1@demo-bank.test',
  fromAddress: 'alertas@demo-bank.test',
  fromDomain: 'demo-bank.test',
  subject: 'Notificación de consumo',
  sentAt: null,
  html: '<table><tr><td>Monto</td><td>RD$ 1,250.00</td></tr><tr><td>Fecha</td><td>25/11/2026 14:05</td></tr><tr><td>Comercio</td><td>Supermercado Demo</td></tr></table>',
  text: null,
  ...over,
})

describe('parseDecoded', () => {
  it('parses a known template into a validated event with high confidence', () => {
    const r = parseDecoded(email({}), [demoBank])
    expect(r.status).toBe('parsed')
    expect(r.confidence).toBeGreaterThanOrEqual(AUTO_RECORD_CONFIDENCE)
    expect(r.event).toEqual({
      bankId: 'demo-bank',
      templateId: 'purchase-v1',
      eventType: 'purchase',
      amount: '1250.00',
      currency: 'DOP',
      occurredOn: '2026-11-25',
      occurredAt: '14:05',
      merchant: 'Supermercado Demo',
    })
    expect(r.parserVersion).toMatch(/^core-/)
    expect(r.trace.length).toBeGreaterThan(0)
  })

  it('sends low-confidence extractions to review instead of recording them', () => {
    const r = parseDecoded(email({ html: '<table><tr><td>Monto</td><td>RD$ 10.00</td></tr><tr><td>Fecha</td><td>25/11/2026</td></tr></table>' }), [demoBank])
    expect(r.status).toBe('needs_review')
    expect(r.event?.amount).toBe('10.00')
  })

  it('ignores non-movement emails with an auditable reason', () => {
    const r = parseDecoded(email({ subject: 'Tu código de verificación' }), [demoBank])
    expect(r).toMatchObject({ status: 'ignored', reason: 'otp', bankId: 'demo-bank' })
  })

  it('flags a known bank with an unknown template (likely a template change)', () => {
    const r = parseDecoded(email({ subject: 'Nuevo formato' }), [demoBank])
    expect(r).toMatchObject({ status: 'unknown_template', bankId: 'demo-bank', reason: 'no template matched' })
  })

  it('turns an email too big to be read into a notice, whoever sent it and whatever its subject says', () => {
    const big = { html: null, text: null, oversized: true as const }
    for (const subject of ['Notificación de consumo', 'Tu código de verificación', 'Nuevo formato']) {
      const r = parseDecoded(email({ ...big, subject }), [demoBank])
      expect(r).toMatchObject({ status: 'needs_review', reason: 'email_too_large', bankId: 'demo-bank' })
      expect(r.event).toBeUndefined()
    }
    const stranger = parseDecoded(email({ ...big, fromDomain: 'otro-banco.test' }), [demoBank])
    expect(stranger).toMatchObject({ status: 'needs_review', reason: 'email_too_large' })
    expect(stranger.bankId).toBeUndefined()
  })

  it('does not apply any bank rule to an unknown sender', () => {
    const r = parseDecoded(email({ fromAddress: 'x@otro-banco.test', fromDomain: 'otro-banco.test' }), [demoBank])
    expect(r).toMatchObject({ status: 'unknown_template', reason: 'unknown sender otro-banco.test' })
    expect(r.bankId).toBeUndefined()
  })

  it('accepts subdomains of the bank but not look-alike domains', () => {
    expect(parseDecoded(email({ fromDomain: 'mail.demo-bank.test' }), [demoBank]).status).toBe('parsed')
    expect(parseDecoded(email({ fromDomain: 'evildemo-bank.test' }), [demoBank]).status).toBe('unknown_template')
  })

  it('sends extraction failures and invalid events to review, never records them', () => {
    expect(parseDecoded(email({ html: '<p>sin datos</p>' }), [demoBank])).toMatchObject({ status: 'needs_review' })
    const zero = parseDecoded(email({ html: '<table><tr><td>Monto</td><td>RD$ 0.00</td></tr><tr><td>Fecha</td><td>25/11/2026</td></tr><tr><td>Comercio</td><td>X</td></tr></table>' }), [demoBank])
    expect(zero.status).toBe('needs_review')
    expect(zero.reason).toMatch(/amount/)
    expect(zero.event).toBeUndefined()
  })
})

describe('bodyText for "Ver correo"', () => {
  // Fictitious emails (AGENTS.md §8).
  const raw = (from: string, subject: string, html: string) =>
    `From: ${from}\r\nSubject: ${subject}\r\nMessage-ID: <t@test>\r\nContent-Type: text/html; charset="UTF-8"\r\n\r\n${html}`

  it('keeps the visible text as plain lines (no HTML)', async () => {
    const { result } = await parseEmail(raw('alertas@demo-bank.test', 'Aviso', '<p>Hola <b>Cliente</b></p><p>Su certificado <a href="https://x.test">vence</a> pronto.</p>'), ADAPTERS)
    expect(result.bodyText).toBe('Hola Cliente\nSu certificado vence pronto.')
  })

  it('keeps no text for a security notice (it can carry a password)', async () => {
    const { result } = await parseEmail(raw('no-reply@apap.com.do', 'Notificación: Recuperacion de contraseña', '<p>Tu clave temporal es: Demo-123</p>'), ADAPTERS)
    expect(result.reason).toBe('security_notice')
    expect(result.bodyText).toBeUndefined()
  })
})
