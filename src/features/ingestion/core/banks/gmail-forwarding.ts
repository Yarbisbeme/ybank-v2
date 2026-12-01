import type { DecodedEmail } from '../mime/decode.ts'
import type { BankAdapter } from './adapter.ts'

/**
 * Not a bank: when the user sets up automatic forwarding, Gmail sends a confirmation email to
 * the YBank address. The user cannot read that inbox, so the app must show the confirmation
 * link. It is kept as "ignored" with this reason and the link as actionUrl.
 *
 * Anyone can send an email that claims to come from forwarding-noreply@google.com, so the link
 * is only accepted on Google's own hosts over https: a forged email cannot turn the app's
 * "Confirmar en Gmail" button into a phishing link.
 */
export const GMAIL_FORWARDING_REASON = 'gmail_forwarding_confirmation'

const GOOGLE_CONFIRMATION_HOSTS = new Set(['mail-settings.google.com', 'mail.google.com'])

/** The first link in the email that is a Gmail confirmation link on a Google host, or undefined. */
export function gmailConfirmationUrl(email: Pick<DecodedEmail, 'text' | 'html'>): string | undefined {
  const sources = [email.text ?? '', (email.html ?? '').replace(/&amp;/g, '&')]
  for (const source of sources) {
    for (const match of source.matchAll(/https:\/\/[^\s"'<>]+/g)) {
      let url: URL
      try {
        url = new URL(match[0])
      } catch {
        continue
      }
      if (url.protocol === 'https:' && GOOGLE_CONFIRMATION_HOSTS.has(url.hostname) && url.pathname.startsWith('/mail/')) {
        return url.toString()
      }
    }
  }
  return undefined
}

export const gmailForwarding: BankAdapter = {
  bankId: 'gmail',
  senderDomains: ['google.com'],
  identify(email) {
    const fromForwarding = email.fromAddress === 'forwarding-noreply@google.com'
    return fromForwarding && /reenv[ií]o|forwarding/i.test(email.subject) ? { templateId: 'forwarding-confirmation' } : null
  },
  extract(_templateId, email) {
    const actionUrl = gmailConfirmationUrl(email)
    return {
      kind: 'ignored',
      reason: GMAIL_FORWARDING_REASON,
      actionUrl,
      trace: [
        { field: 'reason', rule: 'sender:forwarding-noreply', value: GMAIL_FORWARDING_REASON },
        { field: 'actionUrl', rule: 'link:google-host', value: actionUrl ? new URL(actionUrl).hostname : '(none)' },
      ],
    }
  },
}
