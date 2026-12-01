import { describe, expect, it } from 'vitest'
import { gmailConfirmationUrl, gmailForwarding, GMAIL_FORWARDING_REASON } from './gmail-forwarding'
import { parseDecoded } from '../parse'
import type { DecodedEmail } from '../mime/decode'

// Fictitious confirmation emails (same shape as Gmail's; no real link or address).
const LINK = 'https://mail-settings.google.com/mail/vf-%5BDEMO-token%5D-abc123'
const email = (over: Partial<DecodedEmail>): DecodedEmail => ({
  messageId: 'g1@google.com',
  fromAddress: 'forwarding-noreply@google.com',
  fromDomain: 'google.com',
  subject: 'Confirmación de reenvío de Gmail - Recibir correos de cliente@example.com',
  sentAt: null,
  html: null,
  text: `Para permitir el reenvío, haz clic en el siguiente enlace:\n${LINK}\nSi no lo solicitaste, ignora este mensaje.`,
  ...over,
})

describe('gmailConfirmationUrl', () => {
  it('finds the confirmation link in the text or the HTML', () => {
    expect(gmailConfirmationUrl(email({}))).toBe(LINK)
    expect(gmailConfirmationUrl({ text: null, html: `<a href="${LINK}&amp;x=1">Confirmar</a>` })).toBe(`${LINK}&x=1`)
  })

  it('never accepts a link outside Google hosts, or without https', () => {
    for (const bad of [
      'https://mail-settings.google.com.evil.test/mail/vf-x',
      'https://evil.test/mail/vf-x?u=https://mail.google.com/mail/',
      'https://mail-settingsXgoogle.com/mail/vf-x',
      'http://mail-settings.google.com/mail/vf-x',
      'https://accounts.google.com/mail/vf-x',
    ]) {
      expect(gmailConfirmationUrl({ text: `Confirma: ${bad}`, html: null }), bad).toBeUndefined()
    }
  })

  it('skips a phishing link and takes the real one after it', () => {
    expect(gmailConfirmationUrl({ text: `https://evil.test/mail/x\n${LINK}`, html: null })).toBe(LINK)
  })
})

describe('gmailForwarding adapter', () => {
  it('keeps the email as ignored with the link as actionUrl', () => {
    const result = parseDecoded(email({}), [gmailForwarding])
    expect(result).toMatchObject({ status: 'ignored', reason: GMAIL_FORWARDING_REASON, actionUrl: LINK })
  })

  it('a forged confirmation with a foreign link carries no actionUrl', () => {
    const result = parseDecoded(email({ text: 'Confirma aquí: https://evil.test/mail/vf-x' }), [gmailForwarding])
    expect(result.status).toBe('ignored')
    expect(result.actionUrl).toBeUndefined()
  })
})
